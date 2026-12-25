import { createClient, type RealtimeChannel, type SupabaseClient, type User } from '@supabase/supabase-js';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { AppFailure, AppResult } from '../../shared/contracts';
import type {
  CloudAccountState,
  CloudAuthInput,
  CloudConfiguration,
  CloudConfigurationInput,
  CloudInstallationBinding,
  CloudLink,
  CloudProfileRemovalInput,
  CloudSchemaState,
  CloudStatus,
  CloudTarumtProfile,
  CloudVerifiedDestructiveInput,
  SyncConflict,
  SyncConflictResolution,
  SyncMutation,
  SyncState,
  WorkspaceCloudChange,
} from '../../shared/sync';
import type { CredentialCipher } from '../persistence/credential-cipher';
import type { DatabaseService } from '../persistence/database';

export const TENDO_CLOUD_SCHEMA_VERSION = 16;

const SYNC_METADATA_FIELDS = new Set(['updatedAt', 'observedAt']);

// Enforce the installation's recovery lock even for direct RPCs outside the sync worker.
export const restoreOnlyFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { pathname } = new URL(request.url);
  const read = request.method === 'GET' || request.method === 'HEAD';
  const permittedPost = request.method === 'POST' && [
    '/auth/v1/token', '/auth/v1/logout', '/rest/v1/rpc/get_tendo_cloud_schema_version',
  ].includes(pathname);
  if (!permittedPost && (!read || pathname.includes('/rpc/'))) {
    throw new Error('Cloud writes are disabled during restore verification.');
  }
  return fetch(request);
};

interface EnvironmentCloudConfiguration {
  restoreOnly?: boolean;
  projectUrl?: string;
  publishableKey?: string;
  migrationDirectory?: string;
  platform?: 'macos' | 'windows' | 'web';
  deviceLabel?: string;
}

function failure(message: string, details?: string): AppFailure {
  return { ok: false, code: 'CONNECTIVITY', message, ...(details ? { details } : {}) };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

function payloadHash(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null;
  const meaningfulPayload = Object.fromEntries(
    Object.entries(payload).filter(([field]) => !SYNC_METADATA_FIELDS.has(field)),
  );
  return createHash('sha256').update(JSON.stringify(canonicalize(meaningfulPayload))).digest('hex');
}

function plannerFieldIsEmptyOnBothSides(field: string, previous: Record<string, unknown>, next: Record<string, unknown>): boolean {
  return (field === 'reminders' || field === 'officialExamLink') && previous[field] == null && next[field] == null;
}

function changedFields(entityType: SyncMutation['entityType'], previous: Record<string, unknown> | null, next: Record<string, unknown>): string[] {
  if (!previous) return Object.keys(next).filter((field) => !SYNC_METADATA_FIELDS.has(field)).sort();
  // Older workspace scans omitted optional fields that direct Planner saves sent as null.
  return [...new Set([...Object.keys(previous), ...Object.keys(next)])]
    .filter((field) => !SYNC_METADATA_FIELDS.has(field))
    .filter((field) => entityType !== 'planner_item' || !plannerFieldIsEmptyOnBothSides(field, previous, next))
    .filter((field) => JSON.stringify(canonicalize(previous[field])) !== JSON.stringify(canonicalize(next[field])))
    .sort();
}

export function reconcilePendingCreate(
  mutation: SyncMutation | null,
  change: WorkspaceCloudChange,
): { action: 'none' | 'acknowledge' | 'rebase'; changedFields: string[] } {
  if (!mutation || mutation.operation !== 'create' || change.deleted || !change.payload) return { action: 'none', changedFields: [] };
  const fields = changedFields(mutation.entityType, change.payload, mutation.payload);
  return fields.length === 0
    ? { action: 'acknowledge', changedFields: [] }
    : { action: 'rebase', changedFields: fields };
}

export function realtimeTargetAccount(
  row: Record<string, unknown>,
  binding: CloudInstallationBinding | null,
  links: CloudLink[],
): string | null {
  if (!binding || binding.syncPaused || Number(row.generation) !== binding.generation) return null;
  const profileId = String(row.tarumt_profile_id ?? '');
  return links.find((candidate) => candidate.cloudUserId === binding.cloudUserId && candidate.cloudProfileId === profileId)?.accountId ?? null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

export function deriveSupabaseProjectRef(projectUrl: string): string | null {
  try {
    const hostname = new URL(projectUrl).hostname.toLowerCase();
    const match = hostname.match(/^([a-z0-9-]+)\.supabase\.co$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function normalizeCloudConfiguration(
  input: CloudConfigurationInput,
  source: CloudConfiguration['source'] = 'settings',
): CloudConfiguration {
  let parsed: URL;
  try {
    parsed = new URL(input.projectUrl.trim());
  } catch {
    throw new Error('Enter a valid Supabase Project URL.');
  }
  const localDevelopment = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:' && !(localDevelopment && parsed.protocol === 'http:')) {
    throw new Error('Supabase Project URL must use HTTPS.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Enter only the public Supabase Project URL.');
  }
  const publishableKey = input.publishableKey.trim();
  if (!publishableKey.startsWith('sb_publishable_') || publishableKey.length < 30) {
    throw new Error('Enter the Supabase publishable key beginning with sb_publishable_.');
  }
  const projectUrl = parsed.origin;
  return { projectUrl, publishableKey, projectRef: deriveSupabaseProjectRef(projectUrl), source };
}

class EncryptedCloudStorage {
  constructor(private readonly database: DatabaseService, private readonly cipher: CredentialCipher) {}

  async getItem(key: string): Promise<string | null> {
    const encrypted = this.database.getCloudAuthValue(key);
    if (!encrypted) return null;
    try {
      return this.cipher.decrypt(encrypted);
    } catch {
      this.database.removeCloudAuthValue(key);
      return null;
    }
  }

  async setItem(key: string, value: string): Promise<void> {
    this.database.setCloudAuthValue(key, this.cipher.encrypt(value));
  }

  async removeItem(key: string): Promise<void> {
    this.database.removeCloudAuthValue(key);
  }
}

export class CloudService {
  private readonly restoreOnly: boolean;
  private client: SupabaseClient | null = null;
  private clientIdentity: string | null = null;
  private readonly storage: EncryptedCloudStorage;
  private readonly environmentConfiguration: CloudConfiguration | null;
  private readonly migrationDirectory: string | null;
  private readonly platform: 'macos' | 'windows' | 'web';
  private readonly deviceLabel: string;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private readonly syncingAccounts = new Set<string>();
  private realtimeChannel: RealtimeChannel | null = null;
  private realtimeState: CloudStatus['realtimeState'] = 'disabled';
  private readonly realtimeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private dataChanged: ((accountId: string) => void) | null = null;
  private localReset: (() => void) | null = null;

  constructor(
    private readonly database: DatabaseService,
    cipher: CredentialCipher,
    environment: EnvironmentCloudConfiguration = {},
  ) {
    this.storage = new EncryptedCloudStorage(database, cipher);
    this.restoreOnly = environment.restoreOnly === true;
    if (this.restoreOnly) this.database.setCloudSyncPaused(true);
    this.migrationDirectory = environment.migrationDirectory ?? null;
    this.platform = environment.platform ?? 'web';
    this.deviceLabel = environment.deviceLabel?.trim() || 'Tendo device';
    this.database.setLocalDeviceLabel(this.deviceLabel);
    try {
      this.environmentConfiguration = environment.projectUrl && environment.publishableKey
        ? normalizeCloudConfiguration({ projectUrl: environment.projectUrl, publishableKey: environment.publishableKey }, 'environment')
        : null;
    } catch {
      this.environmentConfiguration = null;
    }
  }

  getConfiguration(): CloudConfiguration | null {
    return this.database.getCloudConfiguration() ?? this.environmentConfiguration;
  }

  start(): void {
    if (this.syncTimer) return;
    this.syncTimer = setInterval(() => void this.syncLinkedAccounts(), 60_000);
    void this.status().then(async (status) => {
      if (status.accountState === 'signed_in') await this.ensureRealtimeSubscription();
      await this.syncLinkedAccounts();
    });
  }

  onDataChanged(listener: (accountId: string) => void): void {
    this.dataChanged = listener;
  }

  onLocalReset(listener: () => void): void {
    this.localReset = listener;
  }

  queueLocalChanges(accountId: string): void {
    const binding = this.database.getCloudInstallationBinding();
    if (this.restoreOnly || binding?.initialCloudRestore) return;
    const link = this.database.getCloudLink(accountId);
    if (!binding || !link || link.cloudUserId !== binding.cloudUserId) return;
    this.stageWorkspaceMutations(accountId, binding.generation);
  }

  private async briefClaimClient(accountId: string): Promise<AppResult<{
    client: SupabaseClient;
    profileId: string;
    deviceId: string;
  }>> {
    const binding = this.database.getCloudInstallationBinding();
    const link = this.database.getCloudLink(accountId);
    if (!binding || !link || link.cloudUserId !== binding.cloudUserId) {
      return { ok: false, code: 'VALIDATION', message: 'This Profile is not connected to Tendo Cloud.' };
    }
    if (binding.syncPaused) return { ok: false, code: 'CONNECTIVITY', message: 'Resume Cloud sync before the scheduled brief.' };
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const { data, error } = await ready.data.auth.getUser();
    if (error || data.user?.id !== binding.cloudUserId) {
      return { ok: false, code: 'AUTHENTICATION', message: 'Reconnect the bound Tendo Cloud account.' };
    }
    return { ok: true, data: { client: ready.data, profileId: link.cloudProfileId, deviceId: link.cloudDeviceId } };
  }

  async claimDailyBrief(accountId: string, date: string): Promise<AppResult<{ claimed: boolean; token: string | null }>> {
    const ready = await this.briefClaimClient(accountId);
    if (!ready.ok) return ready;
    const { data, error } = await ready.data.client.rpc('claim_tendo_pa_brief', {
      profile_id: ready.data.profileId, device_id: ready.data.deviceId, target_date: date,
    });
    if (error) return failure('Tendo could not coordinate the daily brief across devices.');
    const item = asRecord(data);
    return { ok: true, data: { claimed: item.claimed === true, token: typeof item.claimToken === 'string' ? item.claimToken : null } };
  }

  async completeDailyBrief(accountId: string, date: string, token: string): Promise<AppResult<boolean>> {
    const ready = await this.briefClaimClient(accountId);
    if (!ready.ok) return ready;
    const { data, error } = await ready.data.client.rpc('complete_tendo_pa_brief', {
      profile_id: ready.data.profileId, target_date: date, token,
    });
    return error ? failure('Tendo could not confirm the daily brief delivery.') : { ok: true, data: data === true };
  }

  async releaseDailyBrief(accountId: string, date: string, token: string): Promise<void> {
    const ready = await this.briefClaimClient(accountId);
    if (!ready.ok) return;
    await ready.data.client.rpc('release_tendo_pa_brief', {
      profile_id: ready.data.profileId, target_date: date, token,
    });
  }

  async claimFollowUp(accountId: string, followUpId: string): Promise<AppResult<{ claimed: boolean; token: string | null }>> {
    const ready = await this.briefClaimClient(accountId);
    if (!ready.ok) return ready;
    const { data, error } = await ready.data.client.rpc('claim_tendo_pa_followup', {
      profile_id: ready.data.profileId, device_id: ready.data.deviceId, target_followup_id: followUpId,
    });
    if (error) return failure('Tendo could not coordinate the follow-up across devices.');
    const item = asRecord(data);
    return { ok: true, data: { claimed: item.claimed === true,
      token: typeof item.claimToken === 'string' ? item.claimToken : null } };
  }

  async completeFollowUp(accountId: string, followUpId: string, token: string): Promise<AppResult<boolean>> {
    const ready = await this.briefClaimClient(accountId);
    if (!ready.ok) return ready;
    const { data, error } = await ready.data.client.rpc('complete_tendo_pa_followup', {
      profile_id: ready.data.profileId, target_followup_id: followUpId, token,
    });
    return error ? failure('Tendo could not confirm the follow-up delivery.') : { ok: true, data: data === true };
  }

  async releaseFollowUp(accountId: string, followUpId: string, token: string): Promise<void> {
    const ready = await this.briefClaimClient(accountId);
    if (!ready.ok) return;
    await ready.data.client.rpc('release_tendo_pa_followup', {
      profile_id: ready.data.profileId, target_followup_id: followUpId, token,
    });
  }

  async configure(input: CloudConfigurationInput): Promise<AppResult<CloudStatus>> {
    try {
      const next = normalizeCloudConfiguration(input);
      const binding = this.database.getCloudInstallationBinding();
      if (binding && binding.projectUrl !== next.projectUrl) {
        return { ok: false, code: 'VALIDATION', message: 'Reset this device before connecting it to another Private Tendo Server.' };
      }
      const previous = this.getConfiguration();
      if (!binding && (!previous || previous.projectUrl !== next.projectUrl || previous.publishableKey !== next.publishableKey)) {
        await this.stopClient();
        this.database.clearCloudAuthStorage();
      } else if (previous?.publishableKey !== next.publishableKey) {
        await this.stopClient();
      }
      this.database.saveCloudConfiguration(next);
      return { ok: true, data: await this.status() };
    } catch (error) {
      return { ok: false, code: 'VALIDATION', message: error instanceof Error ? error.message : 'Check the Cloud configuration.' };
    }
  }

  async clearConfiguration(): Promise<AppResult<CloudStatus>> {
    if (this.database.getCloudInstallationBinding()) {
      return { ok: false, code: 'VALIDATION', message: 'This installation is bound to Tendo Cloud. Use Pause sync or Reset this device.' };
    }
    await this.stopClient();
    this.database.clearCloudConfiguration();
    return { ok: true, data: await this.status() };
  }

  async status(): Promise<CloudStatus> {
    const configuration = this.getConfiguration();
    let binding = this.database.getCloudInstallationBinding();
    if (!configuration) return this.emptyStatus();
    const client = this.getClient(configuration);
    const schema = await this.readSchemaState(client);
    let accountState: CloudAccountState = 'signed_out';
    let email: string | null = binding?.email ?? null;
    let userId: string | null = binding?.cloudUserId ?? null;
    let availableProfiles: CloudTarumtProfile[] = [];
    let cloudRecordCount = 0;
    let message = schema.message;
    try {
      const { data } = await client.auth.getSession();
      if (data.session?.user) {
        if (!binding) {
          email = data.session.user.email ?? null;
          userId = null;
          message = 'Log in again to confirm the Cloud account that will be permanently bound to this installation.';
        } else if (data.session.user.id !== binding.cloudUserId) {
          message = 'Reconnect with the Tendo Cloud account already bound to this installation.';
        } else {
          accountState = 'signed_in';
          email = data.session.user.email ?? binding?.email ?? null;
          userId = data.session.user.id;
          const { data: profiles } = await client.from('tarumt_profiles').select('id,student_id,label,full_name,preferred_device_id,preferred_device_model').order('created_at', { ascending: true });
          availableProfiles = (profiles ?? []).map((profile) => this.cloudProfileFromRow(profile as Record<string, unknown>));
          const { count } = await client.from('workspace_records').select('entity_id', { count: 'exact', head: true }).eq('generation', binding?.generation ?? 1).is('deleted_at', null);
          cloudRecordCount = count ?? 0;
        }
      }
    } catch {
      // Schema connectivity and Auth session state are reported independently.
    }
    return {
      configured: true,
      configuration,
      schemaState: schema.state,
      schemaVersion: schema.version,
      requiredSchemaVersion: TENDO_CLOUD_SCHEMA_VERSION,
      accountState,
      email,
      userId,
      linkedAccountIds: this.database.listCloudLinks()
        .filter((link) => link.cloudUserId === (binding?.cloudUserId ?? userId))
        .map((link) => link.accountId),
      binding,
      syncPaused: binding?.syncPaused ?? false,
      generation: binding?.generation ?? null,
      availableProfiles,
      localRecordCount: this.database.countWorkspaceRecords(),
      cloudRecordCount,
      initialSelectionRequired: Boolean(binding && !binding.initialCloudRestore && this.database.countWorkspaceRecords() > 0 && cloudRecordCount > 0 && this.database.listPrivateAccounts().every((account) => this.database.listSyncRecordVersions(account.id).length === 0)),
      realtimeState: binding?.syncPaused ? 'disabled' : this.realtimeState,
      message,
    };
  }

  async signUp(input: CloudAuthInput): Promise<AppResult<CloudStatus>> {
    if (this.database.getCloudInstallationBinding()) {
      return { ok: false, code: 'VALIDATION', message: 'This installation is already bound to a Tendo Cloud account.' };
    }
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const auth = this.validateAuthInput(input);
    if (!auth.ok) return auth;
    const normalizedEmail = input.email.trim().toLowerCase();
    const { data, error } = await ready.data.auth.signUp({ email: normalizedEmail, password: input.password });
    if (error) return { ok: false, code: 'AUTHENTICATION', message: error.message };
    if (data.session?.user) {
      const bound = await this.bindAuthenticatedUser(ready.data, data.session.user);
      if (!bound.ok) return bound;
    }
    const status = await this.status();
    return { ok: true, data: data.session ? status : { ...status, accountState: 'confirmation_required', email: normalizedEmail, message: 'Confirm the email address, then log in to Tendo Cloud.' } };
  }

  async signIn(input: CloudAuthInput): Promise<AppResult<CloudStatus>> {
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const auth = this.validateAuthInput(input);
    if (!auth.ok) return auth;
    const { data, error } = await ready.data.auth.signInWithPassword({ email: input.email.trim().toLowerCase(), password: input.password });
    if (error) return { ok: false, code: 'AUTHENTICATION', message: error.message };
    const bound = await this.bindAuthenticatedUser(ready.data, data.user);
    if (!bound.ok) {
      await ready.data.auth.signOut({ scope: 'local' });
      return bound;
    }
    return { ok: true, data: await this.status() };
  }

  async signOut(): Promise<AppResult<CloudStatus>> {
    if (this.database.getCloudInstallationBinding()) {
      return { ok: false, code: 'VALIDATION', message: 'This installation stays connected to its Cloud account. Pause sync instead.' };
    }
    const configuration = this.getConfiguration();
    if (configuration) await this.getClient(configuration).auth.signOut({ scope: 'local' });
    this.database.clearCloudAuthStorage();
    return { ok: true, data: await this.status() };
  }

  async pauseSync(): Promise<AppResult<CloudStatus>> {
    if (!this.database.getCloudInstallationBinding()) return { ok: false, code: 'VALIDATION', message: 'Connect Tendo Cloud before pausing synchronization.' };
    this.database.setCloudSyncPaused(true);
    await this.stopRealtimeSubscription();
    return { ok: true, data: await this.status() };
  }

  async resumeSync(): Promise<AppResult<CloudStatus>> {
    const binding = this.database.getCloudInstallationBinding();
    if (this.restoreOnly || binding?.initialCloudRestore) {
      return failure('Uploads are locked until the Cloud restore has been verified.');
    }
    if (!binding) return { ok: false, code: 'VALIDATION', message: 'Connect Tendo Cloud before resuming synchronization.' };
    if (this.database.needsCloudDeviceRegistration()) {
      const ready = await this.requireReadyClient();
      if (!ready.ok) return ready;
      const current = await this.readExistingGeneration(ready.data, binding.cloudUserId);
      if (!current.ok || current.data !== binding.generation) return failure('Verify the restored Cloud workspace before resuming.');
      const registration = await this.registerDevice(ready.data, binding.cloudDeviceId);
      if (!registration.ok || registration.data !== binding.generation) return failure('Unable to register the restored device.');
      this.database.setCloudDeviceRegistrationPending(false);
    }
    this.database.setCloudSyncPaused(false);
    await this.ensureRealtimeSubscription();
    await this.syncLinkedAccounts();
    return { ok: true, data: await this.status() };
  }

  async resetThisDevice(confirmation: string): Promise<AppResult<null>> {
    if (confirmation !== 'RESET TENDO') return { ok: false, code: 'VALIDATION', message: 'Type RESET TENDO exactly to reset this device.' };
    await this.stopClient();
    this.database.factoryReset();
    this.localReset?.();
    return { ok: true, data: null };
  }

  async useCloudOnDevice(confirmation: string): Promise<AppResult<CloudStatus>> {
    if (confirmation !== 'RESET TENDO') return { ok: false, code: 'VALIDATION', message: 'Type RESET TENDO exactly to discard this device data.' };
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const binding = this.database.getCloudInstallationBinding();
    if (!binding) return { ok: false, code: 'VALIDATION', message: 'Connect Tendo Cloud first.' };
    this.database.clearLocalWorkspaceForCloud();
    this.database.setInitialCloudRestore(true);
    const imported = await this.importCloudProfiles(ready.data, binding.cloudUserId, binding.cloudDeviceId, binding.generation);
    if (!imported.ok) return imported;
    this.localReset?.();
    return { ok: true, data: await this.status() };
  }

  async replaceCloudWithDevice(input: CloudVerifiedDestructiveInput): Promise<AppResult<CloudStatus>> {
    if (input.confirmation !== 'REPLACE CLOUD DATA') return { ok: false, code: 'VALIDATION', message: 'Type REPLACE CLOUD DATA exactly.' };
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const binding = this.database.getCloudInstallationBinding();
    if (!binding) return { ok: false, code: 'VALIDATION', message: 'Connect Tendo Cloud first.' };
    const verified = await ready.data.auth.signInWithPassword({ email: binding.email, password: input.password });
    if (verified.error || verified.data.user?.id !== binding.cloudUserId) return { ok: false, code: 'AUTHENTICATION', message: verified.error?.message ?? 'Cloud password verification failed.' };
    const accounts = this.database.listPrivateAccounts();
    const staged = accounts.map((account) => ({ account, profileId: this.database.getCloudLink(account.id)?.cloudProfileId ?? randomUUID(), records: this.database.listWorkspaceRecords(account.id) }));
    const replacementId = randomUUID();
    const recordCount = staged.reduce((total, item) => total + item.records.length, 0);
    const begun = await ready.data.rpc('begin_workspace_replacement', { replacement_id: replacementId, device_id: binding.cloudDeviceId, expected_profiles: staged.length, expected_records: recordCount });
    if (begun.error) return failure('Tendo could not begin the staged Cloud replacement.', begun.error.message);
    for (const item of staged) {
      const profileResult = await ready.data.rpc('stage_workspace_profile', { replacement_id: replacementId, profile_id: item.profileId, student_id: item.account.studentId, label: item.account.label, full_name: item.account.fullName, preferred_device_id: item.account.deviceId || null, preferred_device_model: item.account.deviceModel || null });
      if (profileResult.error) return failure('Tendo could not stage a TARUMT Profile.', profileResult.error.message);
      for (const record of item.records) {
        const recordResult = await ready.data.rpc('stage_workspace_record', { replacement_id: replacementId, profile_id: item.profileId, entity_type: record.entityType, entity_id: record.entityId, payload: record.payload });
        if (recordResult.error) return failure(`Tendo could not stage ${record.entityType}.`, recordResult.error.message);
      }
    }
    const promoted = await ready.data.rpc('promote_workspace_replacement', { replacement_id: replacementId });
    if (promoted.error) return failure('Tendo could not promote the staged Cloud replacement.', promoted.error.message);
    const generation = Number(asRecord(promoted.data).generation);
    this.database.updateCloudGeneration(generation);
    this.database.clearCloudLinksAndSyncMetadata();
    for (const item of staged) {
      this.database.saveCloudLink({ accountId: item.account.id, cloudUserId: binding.cloudUserId, cloudProfileId: item.profileId, cloudDeviceId: binding.cloudDeviceId, linkedAt: new Date().toISOString() });
      await this.pullWorkspaceInventory(ready.data, item.account.id, item.profileId, generation);
      this.dataChanged?.(item.account.id);
    }
    return { ok: true, data: await this.status() };
  }

  async eraseCloudWorkspace(input: CloudVerifiedDestructiveInput): Promise<AppResult<null>> {
    if (input.confirmation !== 'ERASE CLOUD DATA') return { ok: false, code: 'VALIDATION', message: 'Type ERASE CLOUD DATA exactly.' };
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const binding = this.database.getCloudInstallationBinding();
    if (!binding) return { ok: false, code: 'VALIDATION', message: 'Connect Tendo Cloud first.' };
    const verified = await ready.data.auth.signInWithPassword({ email: binding.email, password: input.password });
    if (verified.error || verified.data.user?.id !== binding.cloudUserId) return { ok: false, code: 'AUTHENTICATION', message: verified.error?.message ?? 'Cloud password verification failed.' };
    const erased = await ready.data.rpc('erase_tendo_workspace', { device_id: binding.cloudDeviceId });
    if (erased.error) return failure('Tendo could not erase the Cloud Workspace.', erased.error.message);
    await this.stopClient();
    this.database.factoryReset();
    this.localReset?.();
    return { ok: true, data: null };
  }

  async linkTarumtProfile(accountId: string): Promise<AppResult<CloudStatus>> {
    if (this.restoreOnly || this.database.getCloudInstallationBinding()?.initialCloudRestore) {
      return failure('Profile updates are disabled during Cloud restore.');
    }
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const account = this.database.getPrivateAccount(accountId);
    if (!account) return { ok: false, code: 'VALIDATION', message: 'That local TARUMT Profile no longer exists.' };
    const binding = this.database.getCloudInstallationBinding();
    if (!binding) return { ok: false, code: 'VALIDATION', message: 'Log in to Tendo Cloud before connecting a TARUMT Profile.' };
    const { data: userData, error: userError } = await ready.data.auth.getUser();
    if (userError || userData.user?.id !== binding.cloudUserId) {
      return { ok: false, code: 'AUTHENTICATION', message: 'Reconnect with the Cloud account bound to this installation.' };
    }
    const existingLink = this.database.getCloudLink(accountId);
    if (existingLink && existingLink.cloudUserId !== binding.cloudUserId) {
      return { ok: false, code: 'VALIDATION', message: 'That local TARUMT Profile is linked to another Cloud workspace. Reset this device to change accounts.' };
    }
    const registered = await this.registerDevice(ready.data, binding.cloudDeviceId);
    if (!registered.ok) return registered;
    const { data: existingProfile, error: profileReadError } = await ready.data.from('tarumt_profiles')
      .select('id').eq('user_id', binding.cloudUserId).eq('student_id', account.studentId).maybeSingle();
    if (profileReadError) return failure('Tendo could not check this TARUMT Profile in Cloud.', profileReadError.message);
    if (!existingProfile && this.database.listCloudLinks().length === 0) {
      const { count: workspaceRecordCount, error: recordCountError } = await ready.data.from('workspace_records')
        .select('entity_id', { count: 'exact', head: true })
        .eq('generation', binding.generation)
        .is('deleted_at', null);
      if (recordCountError) return failure('Tendo could not inspect the Cloud Workspace.', recordCountError.message);
      if ((workspaceRecordCount ?? 0) > 0) {
        return { ok: false, code: 'VALIDATION', message: 'This Cloud Workspace already contains other TARUMT Profiles. Log in with one of the Profiles listed in Cloud settings, or wait for Initial Source Selection to replace the complete workspace.' };
      }
    }
    const profileId = typeof existingProfile?.id === 'string' ? existingProfile.id : randomUUID();
    if (!existingProfile) {
      const { error: profileError } = await ready.data.from('tarumt_profiles').insert({ id: profileId, user_id: binding.cloudUserId, student_id: account.studentId, label: account.label, full_name: account.fullName, preferred_device_id: account.deviceId || null, preferred_device_model: account.deviceModel || null });
      if (profileError) return failure('Tendo could not create the Cloud TARUMT Profile.', profileError.message);
    } else {
      const { error: profileUpdateError } = await ready.data.from('tarumt_profiles').update({ label: account.label, full_name: account.fullName, preferred_device_id: account.deviceId || null, preferred_device_model: account.deviceModel || null, updated_at: new Date().toISOString() }).eq('id', profileId);
      if (profileUpdateError) return failure('Tendo could not update the Cloud TARUMT Profile metadata.', profileUpdateError.message);
    }
    try {
      this.database.saveCloudLink({ accountId, cloudUserId: binding.cloudUserId, cloudProfileId: profileId, cloudDeviceId: binding.cloudDeviceId, linkedAt: new Date().toISOString() });
    } catch (error) {
      return { ok: false, code: 'VALIDATION', message: error instanceof Error ? error.message : 'That TARUMT Profile could not be connected.' };
    }
    return { ok: true, data: await this.status() };
  }

  async removeTarumtProfile(input: CloudProfileRemovalInput): Promise<AppResult<CloudStatus>> {
    if (input.scope !== 'device' && input.scope !== 'everywhere') {
      return { ok: false, code: 'VALIDATION', message: 'Choose whether to remove this Profile from this device or everywhere.' };
    }
    const localLink = this.database.getCloudLinkByProfileId(input.profileId);
    const localAccount = localLink ? this.database.getPrivateAccount(localLink.accountId) : null;

    if (input.scope === 'device') {
      if (!localAccount) return { ok: false, code: 'VALIDATION', message: 'This TARUMT Profile is not stored on this device.' };
      if (input.confirmation !== `REMOVE ${localAccount.studentId}`) {
        return { ok: false, code: 'VALIDATION', message: `Type REMOVE ${localAccount.studentId} exactly.` };
      }
      this.database.removeAccount(localAccount.id, 'delete');
      this.localReset?.();
      return { ok: true, data: await this.status() };
    }

    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    const binding = this.database.getCloudInstallationBinding();
    if (!binding) return { ok: false, code: 'VALIDATION', message: 'Connect Tendo Cloud before removing a Cloud Profile.' };
    const { data: userData, error: userError } = await ready.data.auth.getUser();
    if (userError || userData.user?.id !== binding.cloudUserId) {
      return { ok: false, code: 'AUTHENTICATION', message: 'Reconnect with the Cloud account bound to this installation.' };
    }
    const { data: profile, error: profileError } = await ready.data.from('tarumt_profiles')
      .select('id,student_id').eq('id', input.profileId).maybeSingle();
    if (profileError) return failure('Tendo could not inspect this Cloud TARUMT Profile.', profileError.message);
    if (!profile) return { ok: false, code: 'VALIDATION', message: 'That TARUMT Profile is no longer stored in this Cloud Workspace.' };
    const studentId = String(profile.student_id);
    if (input.confirmation !== `REMOVE ${studentId}`) {
      return { ok: false, code: 'VALIDATION', message: `Type REMOVE ${studentId} exactly.` };
    }
    const removed = await ready.data.rpc('remove_tarumt_profile', { profile_id: input.profileId });
    if (removed.error) return failure('Tendo could not remove this TARUMT Profile from Cloud.', removed.error.message);
    if (localAccount) this.database.removeAccount(localAccount.id, 'delete');
    this.localReset?.();
    return { ok: true, data: await this.status() };
  }

  async syncAccount(accountId: string): Promise<AppResult<SyncState>> {
    if (this.restoreOnly || this.database.getCloudInstallationBinding()?.initialCloudRestore) {
      return { ok: true, data: this.database.getSyncState(accountId) };
    }
    if (this.syncingAccounts.has(accountId)) return { ok: true, data: this.database.getSyncState(accountId) };
    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;
    let binding = this.database.getCloudInstallationBinding();
    if (!binding) {
      await this.status();
      binding = this.database.getCloudInstallationBinding();
    }
    if (!binding) return { ok: false, code: 'VALIDATION', message: 'Connect this installation to Tendo Cloud first.' };
    if (binding.syncPaused) return { ok: true, data: this.database.getSyncState(accountId) };
    const link = this.database.getCloudLink(accountId);
    if (!link || link.cloudUserId !== binding.cloudUserId) return { ok: false, code: 'VALIDATION', message: 'Connect this TARUMT Profile to the bound Cloud account first.' };
    const { data: userData, error: userError } = await ready.data.auth.getUser();
    if (userError || userData.user?.id !== binding.cloudUserId) return { ok: false, code: 'AUTHENTICATION', message: 'Reconnect with the Cloud account bound to this installation.' };

    this.syncingAccounts.add(accountId);
    const previous = this.database.getSyncState(accountId);
    this.database.saveSyncState({ ...previous, generation: binding.generation, status: 'syncing', lastError: null });
    try {
      const generation = await this.readWorkspaceGeneration(ready.data);
      if (generation !== binding.generation) {
        await this.stopClient();
        this.database.factoryReset();
        this.localReset?.();
        return { ok: false, code: 'VALIDATION', message: 'This Cloud Workspace was replaced or erased on another device. Tendo reset this local installation before any older data could upload.' };
      }
      const { data: remoteProfile, error: remoteProfileError } = await ready.data.from('tarumt_profiles')
        .select('id').eq('id', link.cloudProfileId).maybeSingle();
      if (remoteProfileError) throw new Error(`Tendo could not verify the Cloud TARUMT Profile: ${remoteProfileError.message}`);
      if (!remoteProfile) {
        this.database.removeAccount(accountId, 'delete');
        this.localReset?.();
        return { ok: true, data: this.database.getSyncState(accountId) };
      }
      const metadataConflictCount = this.database.countMetadataOnlySyncConflicts(accountId);
      if (metadataConflictCount > 0) {
        const { error } = await ready.data.rpc('resolve_metadata_only_workspace_conflicts');
        if (error) throw new Error(`Tendo could not clear obsolete timestamp conflicts: ${error.message}`);
        this.database.dismissMetadataOnlySyncConflicts(accountId);
      }
      const requiresInventoryRepair = this.database.needsSyncInventoryRepair(accountId);
      await this.prepareInitialDirection(ready.data, accountId, link.cloudProfileId, generation);
      if (requiresInventoryRepair) {
        await this.pullWorkspaceInventory(ready.data, accountId, link.cloudProfileId, generation);
        this.database.finishSyncInventoryRepair(accountId);
      } else {
        await this.pullWorkspaceChanges(ready.data, accountId, link.cloudProfileId, generation);
      }
      this.stageWorkspaceMutations(accountId, generation);
      await this.pushWorkspaceMutations(ready.data, accountId, link);
      await this.pullWorkspaceChanges(ready.data, accountId, link.cloudProfileId, generation);
      if (this.database.listSyncConflicts(accountId).length > 0) {
        this.database.saveSyncState({ ...this.database.getSyncState(accountId), status: 'conflict', lastError: null });
      }
      this.dataChanged?.(accountId);
      return { ok: true, data: this.database.getSyncState(accountId) };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tendo Cloud synchronization failed.';
      this.database.saveSyncState({ ...this.database.getSyncState(accountId), status: 'error', lastError: message });
      return { ok: false, code: 'CONNECTIVITY', message };
    } finally {
      this.syncingAccounts.delete(accountId);
    }
  }

  listConflicts(accountId: string): AppResult<SyncConflict[]> {
    const binding = this.database.getCloudInstallationBinding();
    const link = this.database.getCloudLink(accountId);
    if (!binding || !link || link.cloudUserId !== binding.cloudUserId) {
      return { ok: true, data: [] };
    }
    return { ok: true, data: this.database.listSyncConflicts(accountId) };
  }

  async resolveConflict(
    accountId: string,
    conflictId: string,
    resolution: SyncConflictResolution,
  ): Promise<AppResult<SyncConflict[]>> {
    if (resolution !== 'cloud' && resolution !== 'local') {
      return { ok: false, code: 'VALIDATION', message: 'Choose either the Cloud version or this device.' };
    }

    const binding = this.database.getCloudInstallationBinding();
    const link = this.database.getCloudLink(accountId);
    if (!binding || !link || link.cloudUserId !== binding.cloudUserId) {
      return { ok: false, code: 'VALIDATION', message: 'Connect this TARUMT Profile to its bound Cloud account first.' };
    }
    if (binding.syncPaused) {
      return { ok: false, code: 'VALIDATION', message: 'Resume synchronization before resolving a Cloud issue.' };
    }

    const conflict = this.database.listSyncConflicts(accountId).find((candidate) => candidate.id === conflictId);
    if (!conflict) {
      return { ok: false, code: 'VALIDATION', message: 'That sync issue is no longer waiting for a decision.' };
    }

    const ready = await this.requireReadyClient();
    if (!ready.ok) return ready;

    try {
      const generation = await this.readWorkspaceGeneration(ready.data);
      if (generation !== binding.generation) {
        return { ok: false, code: 'VALIDATION', message: 'This Cloud Workspace changed on another device. Refresh Tendo before resolving this issue.' };
      }

      const { data, error } = await ready.data.rpc('resolve_workspace_conflict', {
        conflict_id: conflict.id,
        resolution,
        resolution_mutation_id: resolution === 'local' ? randomUUID() : null,
      });
      if (error) return failure('Tendo could not resolve this sync issue.', error.message);

      const result = asRecord(data);
      const acceptedRecord = asRecord(result.payload);
      const acceptedPayload = asRecord(acceptedRecord.payload);
      const state = this.database.getSyncState(accountId);
      const deleted = acceptedRecord.deletedAt !== null && acceptedRecord.deletedAt !== undefined;
      this.database.resolveSyncConflict(conflict.id, resolution === 'cloud' ? 'resolved_cloud' : 'resolved_local');
      this.database.applyWorkspaceCloudChanges(accountId, [{
        sequence: state.pullCursor,
        entityType: conflict.entityType,
        entityId: conflict.entityId,
        revision: Number(acceptedRecord.revision ?? result.revision),
        fieldVersions: asRecord(acceptedRecord.fieldVersions) as Record<string, number>,
        deleted,
        payload: deleted ? null : acceptedPayload,
        payloadHash: deleted ? null : payloadHash(acceptedPayload),
      }], state.pullCursor);

      await this.syncAccount(accountId);
      this.dataChanged?.(accountId);
      return { ok: true, data: this.database.listSyncConflicts(accountId) };
    } catch (error) {
      return failure('Tendo could not apply the selected sync version.', error instanceof Error ? error.message : String(error));
    }
  }

  getSetupSql(): AppResult<string> {
    if (!this.migrationDirectory) return { ok: false, code: 'INTERNAL', message: 'Tendo Cloud setup files are unavailable in this build.' };
    try {
      const files = readdirSync(this.migrationDirectory).filter((name) => name.endsWith('.sql')).sort();
      if (files.length === 0) return { ok: false, code: 'INTERNAL', message: 'Tendo Cloud setup files are unavailable in this build.' };
      const sql = files.map((name) => `-- ${name}\n${readFileSync(path.join(this.migrationDirectory!, name), 'utf8').trim()}\n`).join('\n');
      return { ok: true, data: sql };
    } catch (error) {
      return { ok: false, code: 'INTERNAL', message: 'Tendo could not read the Cloud setup files.', details: error instanceof Error ? error.message : String(error) };
    }
  }

  async dispose(): Promise<void> {
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
    await this.stopClient();
  }

  private emptyStatus(): CloudStatus {
    const binding = this.database.getCloudInstallationBinding();
    return { configured: false, configuration: null, schemaState: 'unchecked', schemaVersion: null, requiredSchemaVersion: TENDO_CLOUD_SCHEMA_VERSION, accountState: 'signed_out', email: binding?.email ?? null, userId: binding?.cloudUserId ?? null, linkedAccountIds: [], binding, syncPaused: binding?.syncPaused ?? false, generation: binding?.generation ?? null, availableProfiles: [], message: null };
  }

  private getClient(configuration: CloudConfiguration): SupabaseClient {
    const identity = `${configuration.projectUrl}|${configuration.publishableKey}`;
    if (this.client && this.clientIdentity === identity) return this.client;
    if (this.client) void this.client.auth.stopAutoRefresh();
    this.clientIdentity = identity;
    this.client = createClient(configuration.projectUrl, configuration.publishableKey, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false, storage: this.storage, flowType: 'pkce' },
      global: this.restoreOnly ? { fetch: restoreOnlyFetch } : undefined,
    });
    return this.client;
  }

  private async stopClient(): Promise<void> {
    await this.stopRealtimeSubscription();
    if (this.client) await this.client.auth.stopAutoRefresh();
    this.client = null;
    this.clientIdentity = null;
  }

  private async ensureRealtimeSubscription(client?: SupabaseClient): Promise<void> {
    const configuration = this.getConfiguration();
    const binding = this.database.getCloudInstallationBinding();
    const activeClient = client ?? (configuration ? this.getClient(configuration) : null);
    if (!activeClient || !binding || binding.syncPaused || this.realtimeChannel) return;
    this.realtimeState = 'connecting';
    const channel = activeClient.channel(`tendo-sync-${binding.cloudUserId}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'sync_changes',
        filter: `user_id=eq.${binding.cloudUserId}`,
      }, (payload) => this.handleRealtimeChange(asRecord(payload.new)));
    this.realtimeChannel = channel;
    channel.subscribe((state) => {
      if (state === 'SUBSCRIBED') this.realtimeState = 'connected';
      else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') this.realtimeState = 'error';
      else if (state === 'CLOSED') this.realtimeState = 'disabled';
    });
  }

  private async stopRealtimeSubscription(): Promise<void> {
    for (const timer of this.realtimeTimers.values()) clearTimeout(timer);
    this.realtimeTimers.clear();
    const channel = this.realtimeChannel;
    this.realtimeChannel = null;
    this.realtimeState = 'disabled';
    if (channel && this.client) await this.client.removeChannel(channel);
  }

  private handleRealtimeChange(row: Record<string, unknown>): void {
    const binding = this.database.getCloudInstallationBinding();
    const accountId = realtimeTargetAccount(row, binding, this.database.listCloudLinks());
    if (!accountId) return;
    const existing = this.realtimeTimers.get(accountId);
    if (existing) clearTimeout(existing);
    this.realtimeTimers.set(accountId, setTimeout(() => {
      this.realtimeTimers.delete(accountId);
      void this.syncAccount(accountId);
    }, 300));
  }

  private async readSchemaState(client: SupabaseClient): Promise<{ state: CloudSchemaState; version: number | null; message: string | null }> {
    try {
      const { data, error } = await client.rpc('get_tendo_cloud_schema_version');
      if (error) {
        const missing = error.code === 'PGRST202' || error.code === '42883' || /could not find|does not exist/i.test(error.message);
        return missing ? { state: 'unprepared', version: null, message: 'This Supabase project does not have the Tendo Cloud schema yet.' } : { state: 'unreachable', version: null, message: error.message };
      }
      const version = typeof data === 'number' ? data : Number(data);
      if (!Number.isFinite(version)) return { state: 'unprepared', version: null, message: 'Tendo could not read the Cloud schema version.' };
      if (version < TENDO_CLOUD_SCHEMA_VERSION) return { state: 'outdated', version, message: `Cloud schema ${version} must be updated to ${TENDO_CLOUD_SCHEMA_VERSION}.` };
      return { state: 'ready', version, message: null };
    } catch (error) {
      return { state: 'unreachable', version: null, message: error instanceof Error ? error.message : 'Tendo could not reach this Supabase project.' };
    }
  }

  private async requireReadyClient(): Promise<AppResult<SupabaseClient>> {
    const configuration = this.getConfiguration();
    if (!configuration) return { ok: false, code: 'VALIDATION', message: 'Configure a Supabase project before using Tendo Cloud.' };
    const client = this.getClient(configuration);
    const schema = await this.readSchemaState(client);
    if (schema.state !== 'ready') return failure(schema.message ?? 'Prepare the Supabase project before using Tendo Cloud.');
    return { ok: true, data: client };
  }

  private validateAuthInput(input: CloudAuthInput): AppResult<null> {
    const email = input.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, code: 'VALIDATION', message: 'Enter a valid email address.' };
    if (input.password.length < 8) return { ok: false, code: 'VALIDATION', message: 'Tendo Cloud password must contain at least eight characters.' };
    return { ok: true, data: null };
  }

  private async bindAuthenticatedUser(client: SupabaseClient, user: User): Promise<AppResult<null>> {
    const configuration = this.getConfiguration();
    if (!configuration) return { ok: false, code: 'VALIDATION', message: 'Configure a Supabase project first.' };
    const existing = this.database.getCloudInstallationBinding();
    if (existing && (existing.cloudUserId !== user.id || existing.projectUrl !== configuration.projectUrl)) {
      return { ok: false, code: 'AUTHENTICATION', message: `This installation is bound to ${existing.email}. Reset this device to use another Cloud account.` };
    }
    const deviceId = existing?.cloudDeviceId ?? this.database.getOrCreateInstallationId();
    const registered = this.restoreOnly
      ? await this.readExistingGeneration(client, user.id)
      : await this.registerDevice(client, deviceId);
    if (!registered.ok) return registered;
    if (!existing) this.database.removeForeignPilotLinks(user.id);
    this.database.setCloudDeviceRegistrationPending(this.restoreOnly);
    this.database.saveCloudInstallationBinding({ projectUrl: configuration.projectUrl, projectRef: configuration.projectRef, cloudUserId: user.id, email: user.email ?? existing?.email ?? 'Tendo Cloud account', cloudDeviceId: deviceId, generation: registered.data, syncPaused: this.restoreOnly || Boolean(existing?.syncPaused), initialCloudRestore: existing?.initialCloudRestore ?? this.database.listAccounts().length === 0, boundAt: existing?.boundAt ?? new Date().toISOString() });
    this.database.saveCloudDeviceId(user.id, deviceId);
    if (this.database.getCloudInstallationBinding()?.initialCloudRestore) {
      const imported = await this.importCloudProfiles(client, user.id, deviceId, registered.data);
      if (!imported.ok) return imported;
    }
    await this.ensureRealtimeSubscription(client);
    return { ok: true, data: null };
  }

  private cloudProfileFromRow(row: Record<string, unknown>): CloudTarumtProfile {
    return {
      id: String(row.id),
      studentId: String(row.student_id),
      label: String(row.label),
      fullName: row.full_name == null ? null : String(row.full_name),
      preferredDeviceId: row.preferred_device_id == null ? null : String(row.preferred_device_id),
      preferredDeviceModel: row.preferred_device_model == null ? null : String(row.preferred_device_model),
    };
  }

  private async importCloudProfiles(client: SupabaseClient, cloudUserId: string, cloudDeviceId: string, generation: number): Promise<AppResult<null>> {
    const { data, error, count } = await client.from('tarumt_profiles')
      .select('id,student_id,label,full_name,preferred_device_id,preferred_device_model', { count: 'exact' })
      .order('created_at', { ascending: true }).order('id');
    if (error || !data || data.length !== count) return failure('Tendo could not import all Cloud TARUMT Profiles.', error?.message);
    try {
      let restored = 0;
      for (const row of data) {
        const profile = this.cloudProfileFromRow(row as Record<string, unknown>);
        const account = this.database.upsertCloudProfileShell(profile);
        this.database.saveCloudLink({ accountId: account.id, cloudUserId, cloudProfileId: profile.id, cloudDeviceId, linkedAt: new Date().toISOString() });
        restored += await this.pullWorkspaceInventory(client, account.id, profile.id, generation, true);
      }
      const total = await client.from('workspace_records').select('entity_id', { count: 'exact', head: true })
        .eq('generation', generation).is('deleted_at', null);
      const current = await this.readExistingGeneration(client, cloudUserId);
      if (total.error || total.count !== restored || !current.ok || current.data !== generation) {
        throw new Error('The workspace changed or the download is incomplete. Log in again to retry.');
      }
    } catch (importError) {
      return failure('Tendo could not restore the Cloud TARUMT Profiles into SQLite.', importError instanceof Error ? importError.message : String(importError));
    }
    this.database.completeInitialCloudRestore();
    if (this.database.getCloudInstallationBinding()?.syncPaused) this.database.setCloudSyncPaused(true);
    return { ok: true, data: null };
  }

  private async registerDevice(client: SupabaseClient, deviceId: string): Promise<AppResult<number>> {
    const { data, error } = await client.rpc('register_tendo_device', { device_id: deviceId, device_label: this.deviceLabel, device_platform: this.platform });
    if (error) return failure('Tendo could not register this installation with the Private Tendo Server.', error.message);
    const generation = Number(asRecord(data).generation);
    if (!Number.isFinite(generation) || generation < 1) return failure('The Private Tendo Server returned an invalid workspace generation.');
    return { ok: true, data: generation };
  }

  private async readWorkspaceGeneration(client: SupabaseClient): Promise<number> {
    const { data, error } = await client.rpc('get_tendo_workspace_state');
    if (error) throw new Error(`Cloud Workspace state could not be read: ${error.message}`);
    const generation = Number(asRecord(data).generation);
    if (!Number.isFinite(generation) || generation < 1) throw new Error('Cloud Workspace returned an invalid generation.');
    return generation;
  }

  private async readExistingGeneration(client: SupabaseClient, userId: string): Promise<AppResult<number>> {
    const { data, error } = await client.from('tendo_workspaces').select('generation').eq('user_id', userId).single();
    const generation = Number(data?.generation);
    if (error || !Number.isSafeInteger(generation) || generation < 1) return failure('Unable to verify the Cloud workspace generation.');
    return { ok: true, data: generation };
  }

  private async syncLinkedAccounts(): Promise<void> {
    const binding = this.database.getCloudInstallationBinding();
    if (!this.getConfiguration() || !binding || binding.syncPaused) return;
    if (this.realtimeState === 'error' || this.realtimeState === 'disabled') {
      await this.stopRealtimeSubscription();
      await this.ensureRealtimeSubscription();
    }
    for (const link of this.database.listCloudLinks().filter((item) => item.cloudUserId === binding.cloudUserId)) await this.syncAccount(link.accountId);
  }

  private async prepareInitialDirection(client: SupabaseClient, accountId: string, cloudProfileId: string, generation: number): Promise<void> {
    if (this.database.listSyncRecordVersions(accountId).length > 0) return;
    const localCount = this.database.listWorkspaceRecords(accountId).length;
    const { count, error } = await client.from('workspace_records').select('entity_id', { count: 'exact', head: true }).eq('generation', generation).is('deleted_at', null);
    if (error) throw new Error(`Cloud Workspace could not be inspected: ${error.message}`);
    const cloudCount = count ?? 0;
    if (localCount > 0 && cloudCount > 0) {
      if (this.database.getCloudInstallationBinding()?.initialCloudRestore) {
        this.database.clearAcademicDataForCloudRestore(accountId);
        await this.pullWorkspaceInventory(client, accountId, cloudProfileId, generation);
        return;
      }
      throw new Error('This device and Cloud both contain data. Choose Use Cloud on this device or Replace Cloud with this device when Initial Source Selection is available.');
    }
    if (localCount === 0 && cloudCount > 0) await this.pullWorkspaceInventory(client, accountId, cloudProfileId, generation);
  }

  private stageWorkspaceMutations(accountId: string, generation: number): void {
    const records = this.database.listWorkspaceRecords(accountId);
    const recordMap = new Map(records.map((record) => [`${record.entityType}:${record.entityId}`, record]));
    const versions = this.database.listSyncRecordVersions(accountId);
    for (const record of records) {
      if (this.database.hasPendingSyncConflict(accountId, record.entityType, record.entityId)) continue;
      if (this.database.hasPendingSyncMutation(accountId, record.entityType, record.entityId)) continue;
      const version = this.database.getSyncRecordVersion(accountId, record.entityType, record.entityId);
      const hash = payloadHash(record.payload);
      if (version?.payloadHash === hash && !version.deleted) continue;
      const fields = changedFields(record.entityType, version?.payload ?? null, record.payload);
      if (fields.length === 0 && version && !version.deleted) {
        this.database.saveSyncRecordVersion({ ...version, payload: record.payload, payloadHash: hash });
        continue;
      }
      this.database.enqueueSyncMutation({ mutationId: randomUUID(), accountId, entityType: record.entityType, entityId: record.entityId, operation: version && !version.deleted ? 'update' : 'create', baseRevision: version && !version.deleted ? version.revision : null, changedFields: fields, payload: record.payload, createdAt: new Date().toISOString(), attemptCount: 0, lastError: null, generation });
    }
    for (const version of versions) {
      const key = `${version.entityType}:${version.entityId}`;
      if (version.deleted || recordMap.has(key) || this.database.hasPendingSyncConflict(accountId, version.entityType, version.entityId) || this.database.hasPendingSyncMutation(accountId, version.entityType, version.entityId)) continue;
      if (version.entityType === 'pa_calendar_event' && !this.database.getPaGoogleConnection(accountId)) continue;
      const scopedSemester = typeof version.payload?.semesterId === 'string' ? version.payload.semesterId : null;
      const activeSemester = this.database.getCurrentSemester(accountId)?.id;
      if (scopedSemester && activeSemester && scopedSemester !== activeSemester) continue;
      this.database.enqueueSyncMutation({ mutationId: randomUUID(), accountId, entityType: version.entityType, entityId: version.entityId, operation: 'delete', baseRevision: version.revision, changedFields: ['deletedAt'], payload: { deletedAt: new Date().toISOString() }, createdAt: new Date().toISOString(), attemptCount: 0, lastError: null, generation });
    }
  }

  private mutationFields(mutation: SyncMutation): string[] {
    const fields = mutation.changedFields.filter(field => !SYNC_METADATA_FIELDS.has(field));
    if (mutation.entityType !== 'planner_item' || mutation.operation !== 'update') return fields;
    // Older clients could queue empty-field updates while offline. Only discard
    // fields we can compare against the actual base revision.
    const base = this.database.getSyncRecordVersion(mutation.accountId, mutation.entityType, mutation.entityId);
    const previous = base?.payload;
    if (!previous || base.revision !== mutation.baseRevision) return fields;
    return fields.filter(field => !plannerFieldIsEmptyOnBothSides(field, previous, mutation.payload));
  }

  private async pushWorkspaceMutations(client: SupabaseClient, accountId: string, link: NonNullable<ReturnType<DatabaseService['getCloudLink']>>): Promise<void> {
    while (true) {
      const batch = this.database.listPendingSyncMutations(accountId, 50).sort((left, right) => {
        const priority = (type: string) => type === 'semester_state' ? 0 : type === 'semester_archive' ? 1 : 2;
        return priority(left.entityType) - priority(right.entityType) || left.createdAt.localeCompare(right.createdAt);
      });
      if (batch.length === 0) return;
      for (const mutation of batch) {
        const meaningfulFields = this.mutationFields(mutation);
        if (mutation.operation === 'update' && meaningfulFields.length === 0) {
          this.database.acknowledgeSyncMutation(mutation.mutationId);
          continue;
        }
        const { data, error } = await client.rpc('apply_workspace_record_mutation', { mutation_id: mutation.mutationId, device_id: link.cloudDeviceId, tarumt_profile_id: link.cloudProfileId, entity_type: mutation.entityType, entity_id: mutation.entityId, operation: mutation.operation, base_revision: mutation.baseRevision, changed_fields: meaningfulFields, payload: mutation.payload });
        if (error) {
          this.database.recordSyncMutationAttempt(mutation.mutationId, error.message);
          throw new Error(`Cloud upload failed for ${mutation.entityType}: ${error.message}`);
        }
        const result = asRecord(data);
        if (result.result === 'conflict') this.saveConflict(accountId, mutation, result);
        else if (result.result === 'applied') {
          const cloudRecord = asRecord(result.payload);
          const acceptedPayload = asRecord(cloudRecord.payload);
          this.database.saveSyncRecordVersion({ accountId, entityType: mutation.entityType, entityId: mutation.entityId, revision: Number(result.revision), fieldVersions: asRecord(cloudRecord.fieldVersions) as Record<string, number>, deleted: cloudRecord.deletedAt !== null && cloudRecord.deletedAt !== undefined, updatedAt: new Date().toISOString(), payload: acceptedPayload, payloadHash: payloadHash(acceptedPayload) });
        } else throw new Error('Cloud upload returned an unknown result.');
        this.database.acknowledgeSyncMutation(mutation.mutationId);
      }
      if (batch.length < 50) return;
    }
  }

  private saveConflict(accountId: string, mutation: SyncMutation, result: Record<string, unknown>): void {
    const cloudRecord = asRecord(result.cloudPayload);
    this.database.saveSyncConflict({ id: String(result.conflictId), mutationId: mutation.mutationId, accountId, entityType: mutation.entityType, entityId: mutation.entityId, operation: mutation.operation, baseRevision: mutation.baseRevision ?? 1, cloudRevision: Number(result.cloudRevision), changedFields: Array.isArray(result.overlappingFields) ? result.overlappingFields.map(String) : [], localPayload: mutation.payload, cloudPayload: asRecord(cloudRecord.payload), status: 'pending', createdAt: new Date().toISOString(), resolvedAt: null });
  }

  private async pullWorkspaceInventory(client: SupabaseClient, accountId: string, cloudProfileId: string, generation: number, verifyRestore = false): Promise<number> {
    const latestSequence = async () => {
      const { data, error } = await client.from('sync_changes').select('sequence')
        .eq('tarumt_profile_id', cloudProfileId).eq('generation', generation)
        .order('sequence', { ascending: false }).limit(1);
      if (error || !data) throw new Error('Unable to verify the Cloud change cursor.');
      const sequence = Number(data[0]?.sequence ?? 0);
      if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error('Invalid Cloud change cursor.');
      return sequence;
    };
    const cursor = await latestSequence();
    const changes: WorkspaceCloudChange[] = [];
    const seen = new Set<string>();
    let expected: number | null = null;
    do {
      const { data, error, count } = await client.from('workspace_records').select('*', { count: 'exact' })
        .eq('tarumt_profile_id', cloudProfileId).eq('generation', generation).is('deleted_at', null)
        .order('entity_type').order('entity_id').range(changes.length, changes.length + 249);
      if (error || !data || count === null) throw new Error('Could not download a complete Cloud inventory page.');
      expected ??= count;
      if (count !== expected || (!data.length && changes.length < expected)) throw new Error('Incomplete Cloud inventory.');
      for (const row of data) {
        const change = this.workspaceRowChange(row, cursor);
        const key = `${change.entityType}:${change.entityId}`;
        if (seen.has(key)) throw new Error('Duplicate Cloud inventory record.');
        seen.add(key);
        changes.push(change);
      }
    } while (changes.length < expected);
    if (changes.length !== expected || await latestSequence() !== cursor) {
      throw new Error('Cloud changed during the download. Retry the restore.');
    }
    const sorted = this.sortChanges(changes);
    if (!verifyRestore) this.reconcilePendingMutations(accountId, sorted);
    this.database.applyWorkspaceCloudChanges(accountId, sorted, cursor);
    if (verifyRestore) {
      const versions = this.database.listSyncRecordVersions(accountId).filter(version => !version.deleted);
      const saved = new Map(versions.map(version => [`${version.entityType}:${version.entityId}`, version]));
      for (const change of changes) {
        const version = saved.get(`${change.entityType}:${change.entityId}`);
        if (!version || version.revision !== change.revision || !isDeepStrictEqual(version.payload, change.payload)
          || !isDeepStrictEqual(version.fieldVersions, change.fieldVersions)) {
          throw new Error('The local copy does not match the Cloud inventory.');
        }
      }
      if (saved.size !== expected) throw new Error('Unexpected local records during Cloud restore.');
    }
    return changes.length;
  }

  private async pullWorkspaceChanges(client: SupabaseClient, accountId: string, cloudProfileId: string, generation: number): Promise<void> {
    let cursor = this.database.getSyncState(accountId).pullCursor;
    while (true) {
      const { data: changes, error: changeError } = await client.from('sync_changes').select('sequence,entity_type,entity_id,revision,operation').eq('tarumt_profile_id', cloudProfileId).eq('generation', generation).gt('sequence', cursor).order('sequence', { ascending: true }).limit(100);
      if (changeError) throw new Error(`Cloud changes could not be downloaded: ${changeError.message}`);
      if (!changes || changes.length === 0) {
        const state = this.database.getSyncState(accountId);
        this.database.saveSyncState({ ...state, generation, status: 'up_to_date', lastSyncAt: new Date().toISOString(), lastError: null });
        return;
      }
      const ids = [...new Set(changes.map((change) => String(change.entity_id)))];
      const { data: rows, error: rowError } = await client.from('workspace_records').select('*').eq('tarumt_profile_id', cloudProfileId).eq('generation', generation).in('entity_id', ids);
      if (rowError) throw new Error(`Cloud Records could not be downloaded: ${rowError.message}`);
      const byKey = new Map((rows ?? []).map((row) => [`${row.entity_type}:${row.entity_id}`, row as Record<string, unknown>]));
      const batch: WorkspaceCloudChange[] = changes.map((change) => {
        const entityType = change.entity_type as WorkspaceCloudChange['entityType'];
        const entityId = String(change.entity_id);
        const row = byKey.get(`${entityType}:${entityId}`);
        return row ? this.workspaceRowChange(row, Number(change.sequence)) : { sequence: Number(change.sequence), entityType, entityId, revision: Number(change.revision), fieldVersions: {}, deleted: true, payload: null, payloadHash: null };
      });
      cursor = Number(changes.at(-1)!.sequence);
      const sorted = this.sortChanges(batch);
      this.reconcilePendingMutations(accountId, sorted);
      this.database.applyWorkspaceCloudChanges(accountId, sorted, cursor);
      if (changes.length < 100) return;
    }
  }

  private workspaceRowChange(row: Record<string, unknown>, sequence: number): WorkspaceCloudChange {
    const payload = asRecord(row.payload);
    return { sequence, entityType: row.entity_type as WorkspaceCloudChange['entityType'], entityId: String(row.entity_id), revision: Number(row.revision), fieldVersions: asRecord(row.field_versions) as Record<string, number>, deleted: row.deleted_at !== null && row.deleted_at !== undefined, payload, payloadHash: payloadHash(payload) };
  }

  private reconcilePendingMutations(accountId: string, changes: WorkspaceCloudChange[]): void {
    for (const change of changes) {
      const pending = this.database.getPendingSyncMutation(accountId, change.entityType, change.entityId);
      if (pending?.operation === 'update' && pending.entityType === 'planner_item' && !this.mutationFields(pending).length) {
        this.database.acknowledgeSyncMutation(pending.mutationId);
        continue;
      }
      const reconciliation = reconcilePendingCreate(pending, change);
      if (!pending || reconciliation.action === 'none') continue;
      if (reconciliation.action === 'acknowledge') this.database.acknowledgeSyncMutation(pending.mutationId);
      else this.database.rebasePendingCreate(pending.mutationId, change.revision, reconciliation.changedFields);
    }
  }

  private sortChanges(changes: WorkspaceCloudChange[]): WorkspaceCloudChange[] {
    const order = ['semester_state', 'semester_archive', 'course', 'planner_item', 'planner_attachment', 'grade_course', 'grade_component', 'grade_settings', 'manual_session', 'class_session', 'attendance_receipt', 'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record', 'official_result_term', 'official_result_course', 'result_term_label', 'exam_timetable_record', 'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences', 'pa_brief', 'pa_followup', 'pa_calendar_selection', 'pa_calendar_event', 'pa_calendar_time_decision'];
    return [...changes].sort((left, right) => order.indexOf(left.entityType) - order.indexOf(right.entityType) || left.sequence - right.sequence);
  }
}
