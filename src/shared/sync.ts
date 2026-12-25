export const SYNC_ENTITY_TYPES = [
  'semester_state',
  'semester_archive',
  'planner_item',
  'course',
  'planner_attachment',
  'grade_course',
  'grade_component',
  'grade_settings',
  'manual_session',
  'result_term_label',
  'class_session',
  'attendance_receipt',
  'attendance_course_summary',
  'attendance_type_total',
  'attendance_detail_record',
  'official_result_term',
  'official_result_course',
  'exam_timetable_record',
  'pa_memory',
  'pa_activity',
  'pa_catchup_position',
  'pa_preferences',
  'pa_brief',
  'pa_followup',
  'pa_calendar_selection',
  'pa_calendar_event',
  'pa_calendar_time_decision',
] as const;

export type SyncEntityType = typeof SYNC_ENTITY_TYPES[number];
export type SyncOperation = 'create' | 'update' | 'delete';
export type SyncConnectionStatus = 'disabled' | 'paused' | 'offline' | 'syncing' | 'up_to_date' | 'error' | 'conflict';
export type SyncConflictStatus = 'pending' | 'resolved_local' | 'resolved_cloud';
export type SyncConflictResolution = 'local' | 'cloud';
export type CloudProfileRemovalScope = 'device' | 'everywhere';

export interface CloudProfileRemovalInput {
  profileId: string;
  scope: CloudProfileRemovalScope;
  confirmation: string;
}

export interface CloudConfigurationInput {
  projectUrl: string;
  publishableKey: string;
}

export interface CloudConfiguration extends CloudConfigurationInput {
  projectRef: string | null;
  source: 'settings' | 'environment';
}

export type CloudSchemaState = 'unchecked' | 'unprepared' | 'outdated' | 'ready' | 'unreachable';
export type CloudAccountState = 'signed_out' | 'confirmation_required' | 'signed_in';
export type CloudRealtimeState = 'disabled' | 'connecting' | 'connected' | 'error';

export interface CloudTarumtProfile {
  id: string;
  studentId: string;
  label: string;
  fullName: string | null;
  preferredDeviceId: string | null;
  preferredDeviceModel: string | null;
}

export interface CloudInstallationBinding {
  projectUrl: string;
  projectRef: string | null;
  cloudUserId: string;
  email: string;
  cloudDeviceId: string;
  generation: number;
  syncPaused: boolean;
  initialCloudRestore: boolean;
  boundAt: string;
}

export interface CloudStatus {
  configured: boolean;
  configuration: CloudConfiguration | null;
  schemaState: CloudSchemaState;
  schemaVersion: number | null;
  requiredSchemaVersion: number;
  accountState: CloudAccountState;
  email: string | null;
  userId: string | null;
  linkedAccountIds: string[];
  binding?: CloudInstallationBinding | null;
  syncPaused?: boolean;
  generation?: number | null;
  availableProfiles?: CloudTarumtProfile[];
  initialSelectionRequired?: boolean;
  localRecordCount?: number;
  cloudRecordCount?: number;
  realtimeState?: CloudRealtimeState;
  message: string | null;
}

export interface CloudAuthInput {
  email: string;
  password: string;
}

export interface CloudVerifiedDestructiveInput {
  password: string;
  confirmation: string;
}

export interface CloudLink {
  accountId: string;
  cloudUserId: string;
  cloudProfileId: string;
  cloudDeviceId: string;
  linkedAt: string;
}

export interface SyncMutation {
  mutationId: string;
  accountId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperation;
  baseRevision: number | null;
  changedFields: string[];
  payload: Record<string, unknown>;
  createdAt: string;
  attemptCount: number;
  lastError: string | null;
  generation?: number;
}

export interface SyncState {
  accountId: string;
  generation: number;
  pullCursor: number;
  status: SyncConnectionStatus;
  lastSyncAt: string | null;
  lastError: string | null;
}

export interface SyncRecordVersion {
  accountId: string;
  entityType: SyncEntityType;
  entityId: string;
  revision: number;
  fieldVersions: Record<string, number>;
  deleted: boolean;
  updatedAt: string;
  payload?: Record<string, unknown> | null;
  payloadHash?: string | null;
}

export interface SyncConflict {
  id: string;
  mutationId: string;
  accountId: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperation;
  baseRevision: number;
  cloudRevision: number;
  changedFields: string[];
  localPayload: Record<string, unknown>;
  cloudPayload: Record<string, unknown>;
  status: SyncConflictStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export interface WorkspaceCloudChange {
  sequence: number;
  entityType: SyncEntityType;
  entityId: string;
  revision: number;
  fieldVersions: Record<string, number>;
  deleted: boolean;
  payload: Record<string, unknown> | null;
  payloadHash: string | null;
}

export interface LocalWorkspaceRecord {
  entityType: SyncEntityType;
  entityId: string;
  payload: Record<string, unknown>;
}

export type PlannerCloudChange = WorkspaceCloudChange;

export function conflictingFields(
  fieldVersions: Record<string, number>,
  baseRevision: number,
  changedFields: string[],
  operation: SyncOperation,
  cloudRevision: number,
): string[] {
  if (operation === 'create') return [];
  if (operation === 'delete' && cloudRevision > baseRevision) return ['deletedAt'];
  return [...new Set(changedFields)]
    .filter((field) => (fieldVersions[field] ?? 0) > baseRevision)
    .sort();
}

export function applyFieldPatch<T extends Record<string, unknown>>(
  current: T,
  patch: Record<string, unknown>,
  changedFields: string[],
): T {
  const next = { ...current };
  for (const field of new Set(changedFields)) {
    if (Object.prototype.hasOwnProperty.call(patch, field)) next[field as keyof T] = patch[field] as T[keyof T];
  }
  return next;
}
