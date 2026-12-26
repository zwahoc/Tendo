import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AccountSummary, CloudProfileRemovalScope, CloudStatus, SyncConflict, SyncConflictResolution } from '../shared/contracts';
import { Dialog } from './Dialog';
import { FormSection } from './FormSection';

type AuthMode = 'login' | 'create';
type CloudActivity = 'Checking Cloud settings' | 'Checking project' | 'Verifying database' | 'Creating Cloud account' | 'Logging in' | 'Copying setup SQL' | 'Signing out' | 'Pausing sync' | 'Resuming sync' | 'Connecting TARUMT Profile' | 'Synchronizing workspace' | 'Disconnecting project' | 'Using Cloud data' | 'Replacing Cloud data' | 'Resetting this device' | 'Erasing Cloud workspace' | 'Resolving sync issue';
type FeedbackSection = 'project' | 'database' | 'account' | 'profile';
type CloudFeedback = { kind: 'success' | 'error' | 'info'; message: string };
type DestructiveAction = 'use_cloud' | 'replace_cloud' | 'reset_device' | 'erase_cloud';
type AvailableProfile = NonNullable<CloudStatus['availableProfiles']>[number];

function schemaLabel(status: CloudStatus): string {
  if (status.schemaState === 'ready') return 'Supabase PostgreSQL Database ready';
  if (status.schemaState === 'outdated') return `Database update required · schema ${status.schemaVersion}`;
  if (status.schemaState === 'unprepared') return 'Database setup required';
  if (status.schemaState === 'unreachable') return 'Project could not be reached';
  return 'Database not checked';
}

function CheckIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>;
}

function ActionFeedback({ feedback, activity }: { feedback?: CloudFeedback; activity?: CloudActivity | null }) {
  if (activity) return <div className="cloud-action-feedback is-active" role="status" aria-live="polite"><span className="cloud-spinner" aria-hidden="true" /><strong>{activity}…</strong></div>;
  if (!feedback) return null;
  return <div className={`cloud-action-feedback is-${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'} aria-live="polite">{feedback.kind === 'success' && <span className="cloud-feedback-check"><CheckIcon /></span>}<span>{feedback.message}</span></div>;
}

export function CloudSettingsDialog({ account, onClose, embedded = false, onProfilesImported, onAccountsChanged }: { account?: AccountSummary; onClose: () => void; embedded?: boolean; onProfilesImported?: () => void; onAccountsChanged?: (accounts: AccountSummary[]) => void }) {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [activity, setActivity] = useState<CloudActivity | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [reviewingConflictId, setReviewingConflictId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Partial<Record<FeedbackSection, CloudFeedback>>>({});
  const [projectChecked, setProjectChecked] = useState(false);
  const [projectDirty, setProjectDirty] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [destructiveAction, setDestructiveAction] = useState<DestructiveAction | null>(null);
  const [profileRemoval, setProfileRemoval] = useState<AvailableProfile | null>(null);
  const importedRedirected = useRef(false);
  const [redirectAfterAuthentication, setRedirectAfterAuthentication] = useState(false);

  useEffect(() => {
    void refresh(true);
  }, []);

  useEffect(() => {
    if (account || !onProfilesImported || importedRedirected.current || !redirectAfterAuthentication || status?.accountState !== 'signed_in' || !status.availableProfiles?.length) return;
    importedRedirected.current = true;
    onProfilesImported();
  }, [account, onProfilesImported, redirectAfterAuthentication, status?.accountState, status?.availableProfiles?.length]);

  function updateFeedback(section: FeedbackSection, next?: CloudFeedback) {
    setFeedback((current) => ({ ...current, [section]: next }));
  }

  async function refreshConflicts() {
    if (!account) {
      setConflicts([]);
      return;
    }
    const result = await window.tendo.listCloudConflicts(account.id);
    if (result.ok) setConflicts(result.data);
  }

  useEffect(() => {
    if (!account || status?.accountState !== 'signed_in') return;
    void refreshConflicts();
    return window.tendo.onCloudDataChanged((accountId) => {
      if (accountId === account.id) void refreshConflicts();
    });
  }, [account?.id, status?.accountState]);

  function invalidateProject() {
    setProjectDirty(true);
    setProjectChecked(false);
    updateFeedback('project');
    updateFeedback('database');
  }

  async function refresh(initial = false) {
    setActivity(initial ? 'Checking Cloud settings' : 'Verifying database');
    updateFeedback(initial ? 'project' : 'database');
    const result = await window.tendo.getCloudStatus();
    setActivity(null);
    if (result.ok) {
      setStatus(result.data);
      setProjectDirty(false);
      setProjectChecked(result.data.configured && result.data.schemaState !== 'unchecked' && result.data.schemaState !== 'unreachable');
      if (!initial) updateFeedback('database', result.data.schemaState === 'ready'
        ? { kind: 'success', message: 'Supabase PostgreSQL Database ready.' }
        : { kind: result.data.schemaState === 'unreachable' ? 'error' : 'info', message: result.data.message ?? schemaLabel(result.data) });
    } else updateFeedback(initial ? 'project' : 'database', { kind: 'error', message: result.message });
  }

  async function configure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setActivity('Checking project');
    updateFeedback('project');
    updateFeedback('database');
    const result = await window.tendo.configureCloud({
      projectUrl: String(form.get('projectUrl') ?? ''),
      publishableKey: String(form.get('publishableKey') ?? ''),
    });
    setActivity(null);
    if (result.ok) {
      setStatus(result.data);
      setProjectDirty(false);
      const verified = result.data.schemaState !== 'unreachable' && result.data.schemaState !== 'unchecked';
      setProjectChecked(verified);
      updateFeedback('project', verified
        ? { kind: 'success', message: 'Project URL and publishable key are valid.' }
        : { kind: 'error', message: result.data.message ?? 'Tendo could not reach this Supabase project.' });
      if (verified && result.data.schemaState !== 'ready') updateFeedback('database', { kind: 'info', message: result.data.message ?? schemaLabel(result.data) });
    } else updateFeedback('project', { kind: 'error', message: result.message });
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { email: String(form.get('email') ?? ''), password: String(form.get('password') ?? '') };
    setActivity(authMode === 'create' ? 'Creating Cloud account' : 'Logging in');
    updateFeedback('account');
    const result = authMode === 'create'
      ? await window.tendo.signUpCloud(input)
      : await window.tendo.signInCloud(input);
    setActivity(null);
    if (result.ok) {
      setStatus(result.data);
      if (result.data.accountState === 'signed_in') setRedirectAfterAuthentication(true);
      updateFeedback('account', { kind: result.data.accountState === 'confirmation_required' ? 'info' : 'success', message: result.data.message ?? (authMode === 'create' ? 'Tendo Cloud account created.' : 'Tendo Cloud connected.') });
    } else updateFeedback('account', { kind: 'error', message: result.message });
  }

  async function copySetup() {
    setActivity('Copying setup SQL');
    updateFeedback('database');
    const result = await window.tendo.copyCloudSetupSql();
    setActivity(null);
    if (result.ok) updateFeedback('database', { kind: 'success', message: 'Setup SQL copied. Paste it into Supabase SQL Editor, run it once, then return and Verify.' });
    else updateFeedback('database', { kind: 'error', message: result.message });
  }

  async function openCloudGuide() {
    const result = await window.tendo.openExternalUrl('https://github.com/zwahoc/Tendo/blob/main/docs/getting-started/tendo-cloud/README.md');
    if (!result.ok) updateFeedback('project', { kind: 'error', message: result.message });
  }

  async function openSqlEditor() {
    const result = await window.tendo.openCloudSqlEditor();
    if (!result.ok) updateFeedback('database', { kind: 'error', message: result.message });
    else updateFeedback('database', { kind: 'info', message: 'SQL Editor opened in your browser. Run the copied setup SQL there, then return and Verify.' });
  }

  async function signOut() {
    setActivity('Signing out');
    updateFeedback('account');
    const result = await window.tendo.signOutCloud();
    setActivity(null);
    if (result.ok) {
      setStatus(result.data);
      updateFeedback('account', { kind: 'success', message: 'Signed out of Tendo Cloud. Local academic data remains on this device.' });
    } else updateFeedback('account', { kind: 'error', message: result.message });
  }

  async function linkProfile() {
    if (!account) return;
    setActivity('Connecting TARUMT Profile');
    updateFeedback('profile');
    const result = await window.tendo.linkCloudTarumtProfile(account.id);
    setActivity(null);
    if (result.ok) {
      setStatus(result.data);
      updateFeedback('profile', { kind: 'success', message: `${account.label} is connected to this Tendo Cloud account. Workspace sync is ready.` });
    } else updateFeedback('profile', { kind: 'error', message: result.message });
  }

  async function syncNow() {
    if (!account) return;
    setActivity('Synchronizing workspace');
    updateFeedback('profile');
    const result = await window.tendo.syncCloudNow(account.id);
    setActivity(null);
    if (result.ok) {
      await refreshConflicts();
      updateFeedback('profile', result.data.status === 'conflict'
        ? { kind: 'info', message: 'One or more records need your decision. Everything else continues syncing.' }
        : { kind: 'success', message: result.data.status === 'up_to_date' ? 'Workspace data is up to date.' : `Cloud sync: ${result.data.status.replace(/_/g, ' ')}` });
    }
    else updateFeedback('profile', { kind: 'error', message: result.message });
  }

  async function resolveConflict(conflict: SyncConflict, resolution: SyncConflictResolution) {
    if (!account) return;
    setActivity('Resolving sync issue');
    updateFeedback('profile');
    const result = await window.tendo.resolveCloudConflict(account.id, conflict.id, resolution);
    setActivity(null);
    if (!result.ok) {
      updateFeedback('profile', { kind: 'error', message: result.details ? `${result.message} ${result.details}` : result.message });
      return;
    }
    setConflicts(result.data);
    setReviewingConflictId(result.data[0]?.id ?? null);
    updateFeedback('profile', { kind: 'success', message: resolution === 'cloud' ? 'Cloud version kept on this device.' : 'This device’s version was saved to Cloud.' });
  }

  async function toggleSync() {
    const pausing = !(status?.syncPaused ?? false);
    setActivity(pausing ? 'Pausing sync' : 'Resuming sync');
    updateFeedback('account');
    const result = pausing ? await window.tendo.pauseCloudSync() : await window.tendo.resumeCloudSync();
    setActivity(null);
    if (result.ok) {
      setStatus(result.data);
      if (!pausing) await refreshConflicts();
      updateFeedback('account', { kind: 'success', message: pausing ? 'Synchronization paused. Local changes will upload after Resume.' : 'Synchronization resumed and workspace data checked.' });
    } else updateFeedback('account', { kind: 'error', message: result.message });
  }

  async function disconnect() {
    setActivity('Disconnecting project');
    updateFeedback('project');
    const result = await window.tendo.clearCloudConfiguration();
    setActivity(null);
    if (result.ok) {
      setStatus(result.data);
      setProjectChecked(false);
      setProjectDirty(false);
      updateFeedback('project', { kind: 'success', message: 'Cloud project disconnected. Tendo remains available locally.' });
    } else updateFeedback('project', { kind: 'error', message: result.message });
  }

  async function runDestructive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!destructiveAction) return;
    const form = new FormData(event.currentTarget);
    const confirmation = String(form.get('confirmation') ?? '');
    const password = String(form.get('password') ?? '');
    const activityByAction: Record<DestructiveAction, CloudActivity> = {
      use_cloud: 'Using Cloud data', replace_cloud: 'Replacing Cloud data',
      reset_device: 'Resetting this device', erase_cloud: 'Erasing Cloud workspace',
    };
    setActivity(activityByAction[destructiveAction]);
    updateFeedback('account');
    const result = destructiveAction === 'use_cloud'
      ? await window.tendo.useCloudOnDevice(confirmation)
      : destructiveAction === 'replace_cloud'
        ? await window.tendo.replaceCloudWithDevice({ password, confirmation })
        : destructiveAction === 'reset_device'
          ? await window.tendo.resetThisDevice(confirmation)
          : await window.tendo.eraseCloudWorkspace({ password, confirmation });
    setActivity(null);
    if (!result.ok) {
      updateFeedback('account', { kind: 'error', message: result.message });
      return;
    }
    if (result.data && typeof result.data === 'object' && 'configured' in result.data) setStatus(result.data as CloudStatus);
    setDestructiveAction(null);
    updateFeedback('account', { kind: 'success', message: destructiveAction === 'replace_cloud' ? 'This device is now the active Cloud Workspace generation.' : 'Cloud source selection completed.' });
  }

  async function removeProfile(profile: AvailableProfile, scope: CloudProfileRemovalScope, confirmation: string): Promise<string | null> {
    const result = await window.tendo.removeCloudTarumtProfile({ profileId: profile.id, scope, confirmation });
    if (!result.ok) return result.message;
    setStatus(result.data);
    const bootstrap = await window.tendo.bootstrap();
    if (bootstrap.ok) onAccountsChanged?.(bootstrap.data.accounts);
    setProfileRemoval(null);
    return null;
  }

  const configured = status?.configured ?? false;
  const busy = activity !== null;
  const ready = status?.schemaState === 'ready';
  const signedIn = status?.accountState === 'signed_in';
  const profileLinked = account ? status?.linkedAccountIds.includes(account.id) ?? false : false;
  const projectVerified = projectChecked && !projectDirty;
  const databaseVerified = ready && !projectDirty;
  const bound = Boolean(status?.binding);
  const reviewingConflict = conflicts.find((conflict) => conflict.id === reviewingConflictId) ?? null;

  const cloudContent = <>
      {embedded ? <header className="settings-section-heading"><span className="eyebrow">Cloud settings</span><h3>Tendo Cloud</h3><p>Manage the private Supabase project, Cloud account, synchronization, and destructive data controls.</p></header> : <><span className="eyebrow">Optional device sync</span><h2 id="cloud-settings-title">Tendo Cloud</h2><p id="cloud-settings-description" className="form-intro">Connect your own Supabase project. Tendo continues working locally whenever Cloud is disconnected.</p></>}

      <button className="secondary-button compact cloud-guide-link" type="button" onClick={() => void openCloudGuide()}>
        Open Tendo Cloud guide ↗
      </button>

      {!status && <ActionFeedback activity={activity} feedback={feedback.project} />}

      {status && (
        <div className="guided-form cloud-guided-form">
          <FormSection step="01" title="Private Supabase project">
            <form className="cloud-inline-form" onSubmit={configure} key={`${status.configuration?.projectUrl ?? 'empty'}:${configured}`}>
              <div className="form-grid">
                <label><span>Project URL</span><input type="url" name="projectUrl" placeholder="https://your-project-ref.supabase.co" defaultValue={status.configuration?.projectUrl ?? ''} onChange={invalidateProject} required readOnly={bound} /></label>
                <label><span>Publishable key</span><input name="publishableKey" placeholder="sb_publishable_…" defaultValue={status.configuration?.publishableKey ?? ''} onChange={invalidateProject} required /></label>
              </div>
              <div className="cloud-row"><small>{configured ? `${status.configuration?.source === 'settings' ? 'Saved in Tendo Settings' : 'Using developer defaults'}${status.configuration?.projectRef ? ` · ${status.configuration.projectRef}` : ''}` : 'No Cloud project configured'}</small><button className={`secondary-button compact${projectVerified ? ' cloud-verified-button' : ''}`} type="submit" disabled={busy || projectVerified}>{activity === 'Checking project' ? 'Checking…' : projectVerified ? <><CheckIcon />Verified</> : configured ? 'Check project' : 'Connect project'}</button></div>
              <ActionFeedback activity={activity === 'Checking project' || activity === 'Disconnecting project' ? activity : null} feedback={feedback.project} />
            </form>
          </FormSection>

          {configured && !projectDirty && <FormSection step="02" title="Database setup">
            <div className={`cloud-state-card state-${status.schemaState}`}>
              <span><strong>{schemaLabel(status)}</strong>{status.message && <small>{status.message}</small>}</span>
              <button className={`secondary-button compact${databaseVerified ? ' cloud-verified-button' : ''}`} type="button" onClick={() => void refresh()} disabled={busy || databaseVerified}>{activity === 'Verifying database' ? 'Verifying…' : databaseVerified ? <><CheckIcon />Verified</> : 'Verify'}</button>
            </div>
            {(status.schemaState === 'unprepared' || status.schemaState === 'outdated') && <div className="cloud-setup-actions">
              <p>Open this project’s SQL Editor, paste the Tendo setup SQL, run it once, then return and press Verify.</p>
              <div><button className="secondary-button compact" type="button" onClick={() => void openSqlEditor()} disabled={busy}>Open SQL Editor</button><button className="primary-button compact" type="button" onClick={() => void copySetup()} disabled={busy}>{activity === 'Copying setup SQL' ? 'Copying…' : 'Copy setup SQL'}</button></div>
            </div>}
            <ActionFeedback activity={activity === 'Verifying database' || activity === 'Copying setup SQL' ? activity : null} feedback={feedback.database} />
          </FormSection>}

          {configured && ready && !projectDirty && <FormSection step="03" title="Cloud account">
            {signedIn ? <>
              <div className="cloud-account-card"><span><small>Bound Cloud account</small><strong>{status.email ?? 'Tendo Cloud account'}</strong><small>{status.syncPaused ? 'Synchronization paused' : status.realtimeState === 'connected' ? 'Realtime connected · 60-second recovery active' : status.realtimeState === 'error' ? 'Realtime unavailable · using 60-second recovery' : 'Connecting Realtime · 60-second recovery active'}</small></span><button className="secondary-button compact" type="button" onClick={() => void toggleSync()} disabled={busy}>{activity === 'Pausing sync' ? 'Pausing…' : activity === 'Resuming sync' ? 'Resuming…' : status.syncPaused ? 'Resume sync' : 'Pause sync'}</button></div>
              <ActionFeedback activity={activity === 'Pausing sync' || activity === 'Resuming sync' ? activity : null} feedback={feedback.account} />
              {account && <>
                <div className="cloud-profile-link"><span><small>Current TARUMT Profile</small><strong>{account.label} · {account.studentId}</strong></span>{profileLinked ? <button className="primary-button compact" type="button" onClick={() => void syncNow()} disabled={busy || status.syncPaused}>{activity === 'Synchronizing workspace' ? 'Syncing…' : 'Sync now'}</button> : <button className="primary-button compact" type="button" onClick={() => void linkProfile()} disabled={busy}>{activity === 'Connecting TARUMT Profile' ? 'Connecting…' : 'Connect profile'}</button>}</div>
                {conflicts.length > 0 && <div className="cloud-conflict-ticket" role="status"><span className="cloud-conflict-stamp" aria-hidden="true">{conflicts.length}</span><span><strong>{conflicts.length === 1 ? 'One sync decision needed' : `${conflicts.length} sync decisions needed`}</strong><small>Other records keep syncing while you choose which version to keep.</small></span><button className="secondary-button compact" type="button" onClick={() => setReviewingConflictId(conflicts[0].id)} disabled={busy || status.syncPaused}>Review</button></div>}
                <ActionFeedback activity={activity === 'Connecting TARUMT Profile' || activity === 'Synchronizing workspace' || activity === 'Resolving sync issue' ? activity : null} feedback={feedback.profile} />
              </>}
              <CloudProfileCards profiles={status.availableProfiles ?? []} onRemove={setProfileRemoval} />
            </> : <>
              <div className="cloud-auth-switch" role="group" aria-label="Tendo Cloud account action">
                <button type="button" className={authMode === 'login' ? 'active' : ''} aria-pressed={authMode === 'login'} onClick={() => setAuthMode('login')}>Log in</button>
                {!bound && <button type="button" className={authMode === 'create' ? 'active' : ''} aria-pressed={authMode === 'create'} onClick={() => setAuthMode('create')}>Create account</button>}
              </div>
              <form className="cloud-inline-form" onSubmit={authenticate}>
                <div className="form-grid two">
                  <label><span>Email</span><input type="email" name="email" autoComplete="email" defaultValue={status.binding?.email ?? status.email ?? ''} readOnly={bound} required /></label>
                  <label><span>Tendo Cloud password</span><input type="password" name="password" autoComplete={authMode === 'create' ? 'new-password' : 'current-password'} minLength={8} required /></label>
                </div>
                <div className="cloud-row"><small>This password is separate from the TARUMT password.</small><button className="primary-button compact" type="submit" disabled={busy}>{activity === 'Creating Cloud account' ? 'Creating…' : activity === 'Logging in' ? 'Logging in…' : authMode === 'create' ? 'Create account' : 'Log in'}</button></div>
              </form>
              <ActionFeedback activity={activity === 'Creating Cloud account' || activity === 'Logging in' ? activity : null} feedback={feedback.account} />
            </>}
          </FormSection>}
          {status.initialSelectionRequired && <FormSection step="04" title="Choose the source of truth">
            <p>This device and Cloud both contain data. Tendo will not combine them. Choose the complete side to keep.</p>
            <div className="cloud-source-actions">
              <button className="secondary-button" type="button" onClick={() => setDestructiveAction('use_cloud')} disabled={busy}><strong>Use Cloud on this device</strong><small>Erase this local workspace and download Cloud.</small></button>
              <button className="secondary-button danger" type="button" onClick={() => setDestructiveAction('replace_cloud')} disabled={busy}><strong>Replace Cloud with this device</strong><small>Stage this device, then reset every older connected replica.</small></button>
            </div>
          </FormSection>}
        </div>
      )}

      <footer className="guided-form-footer cloud-settings-footer"><small>Cloud setup and TARUMT login are separate. Local data remains usable offline.</small><div>{configured && !bound && <button className="secondary-button compact" type="button" onClick={() => void disconnect()} disabled={busy}>{activity === 'Disconnecting project' ? 'Disconnecting…' : 'Disconnect project'}</button>}{bound && <><button className="secondary-button compact" type="button" onClick={() => setDestructiveAction('reset_device')} disabled={busy}>Reset this device</button><button className="secondary-button compact danger" type="button" onClick={() => setDestructiveAction('erase_cloud')} disabled={busy}>Erase Cloud workspace</button></>}</div></footer>
      {destructiveAction && <CloudDestructiveDialog action={destructiveAction} busy={busy} onClose={() => !busy && setDestructiveAction(null)} onSubmit={runDestructive} />}
      {profileRemoval && <CloudProfileRemovalDialog profile={profileRemoval} onClose={() => setProfileRemoval(null)} onRemove={removeProfile} />}
      {reviewingConflict && <CloudConflictDialog conflict={reviewingConflict} index={conflicts.findIndex((conflict) => conflict.id === reviewingConflict.id) + 1} total={conflicts.length} busy={activity === 'Resolving sync issue'} onClose={() => setReviewingConflictId(null)} onResolve={(resolution) => void resolveConflict(reviewingConflict, resolution)} />}
    </>;

  if (embedded) return <section className="cloud-settings-embedded">{cloudContent}</section>;
  return <Dialog as="section" className="editor-dialog wide cloud-settings-dialog" titleId="cloud-settings-title" descriptionId="cloud-settings-description" initialFocusSelector=".dialog-close" closeOnBackdrop={!busy} closeOnEscape={!busy} onClose={onClose}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
    {cloudContent}
  </Dialog>;
}

export function CloudSyncDialog({ account, onClose, onChanged }: { account: AccountSummary; onClose: () => void; onChanged: () => void }) {
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [activity, setActivity] = useState<'toggle' | 'resolve' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const [statusResult, conflictResult] = await Promise.all([
      window.tendo.getCloudStatus(),
      window.tendo.listCloudConflicts(account.id),
    ]);
    if (statusResult.ok) setStatus(statusResult.data);
    if (conflictResult.ok) setConflicts(conflictResult.data);
  }

  useEffect(() => { void refresh(); }, [account.id]);

  async function toggle() {
    if (!status) return;
    setActivity('toggle');
    setError(null);
    const result = status.syncPaused ? await window.tendo.resumeCloudSync() : await window.tendo.pauseCloudSync();
    setActivity(null);
    if (!result.ok) { setError(result.message); return; }
    setStatus(result.data);
    await refresh();
    onChanged();
  }

  async function resolve(conflict: SyncConflict, resolution: SyncConflictResolution) {
    setActivity('resolve');
    setError(null);
    const result = await window.tendo.resolveCloudConflict(account.id, conflict.id, resolution);
    setActivity(null);
    if (!result.ok) { setError(result.details ? `${result.message} ${result.details}` : result.message); return; }
    setConflicts(result.data);
    setReviewingId(result.data[0]?.id ?? null);
    onChanged();
  }

  const reviewing = conflicts.find((conflict) => conflict.id === reviewingId) ?? null;
  const paused = status?.syncPaused ?? false;
  return <Dialog as="section" className="editor-dialog cloud-sync-dialog" titleId="cloud-sync-title" descriptionId="cloud-sync-description" initialFocusSelector=".dialog-close" closeOnBackdrop={!activity} closeOnEscape={!activity} onClose={onClose}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close" disabled={Boolean(activity)}>×</button>
    <span className="eyebrow">Cloud activity</span>
    <h2 id="cloud-sync-title">Synchronization</h2>
    <p id="cloud-sync-description" className="form-intro">Pause this device or review records changed in two places.</p>
    <div className={`cloud-sync-state${paused ? ' is-paused' : ''}`}><span><strong>{paused ? 'Sync paused' : 'Sync active'}</strong><small>{paused ? 'Local changes wait on this device.' : 'Changes move between this device and Cloud.'}</small></span><button className="secondary-button compact" type="button" onClick={() => void toggle()} disabled={!status || Boolean(activity)}>{activity === 'toggle' ? (paused ? 'Resuming…' : 'Pausing…') : paused ? 'Resume sync' : 'Pause sync'}</button></div>
    {conflicts.length > 0 && <div className="cloud-conflict-ticket" role="status"><span className="cloud-conflict-stamp" aria-hidden="true">{conflicts.length}</span><span><strong>{conflicts.length === 1 ? 'One sync decision needed' : `${conflicts.length} sync decisions needed`}</strong><small>{paused ? 'Resume sync before choosing a version.' : 'Everything else continues syncing.'}</small></span><button className="primary-button compact" type="button" onClick={() => setReviewingId(conflicts[0].id)} disabled={paused || Boolean(activity)}>Review</button></div>}
    {error && <div className="inline-error" role="alert">{error}</div>}
    {reviewing && <CloudConflictDialog conflict={reviewing} index={conflicts.findIndex((conflict) => conflict.id === reviewing.id) + 1} total={conflicts.length} busy={activity === 'resolve'} onClose={() => setReviewingId(null)} onResolve={(resolution) => void resolve(reviewing, resolution)} />}
  </Dialog>;
}

function CloudProfileCards({ profiles, onRemove }: { profiles: AvailableProfile[]; onRemove: (profile: AvailableProfile) => void }) {
  return <div className="cloud-profile-roster">
    <div className="cloud-profile-roster-heading"><span><strong>Profiles stored in Cloud</strong><small>Unlock a Profile with its TARUMT password on each device.</small></span><b>{profiles.length}</b></div>
    {profiles.length > 0 ? <div className="cloud-profile-card-list">
      {profiles.map((profile) => <article className="cloud-profile-card" key={profile.id}>
        <span className="account-avatar">{profile.label.slice(0, 1).toUpperCase()}</span>
        <span><strong>{profile.label}</strong><small>{profile.studentId}{profile.fullName ? ` · ${profile.fullName}` : ''}</small></span>
        <button className="secondary-button compact danger" type="button" onClick={() => onRemove(profile)}>Remove</button>
      </article>)}
    </div> : <p className="cloud-profile-empty">No TARUMT Profiles are stored in this Cloud workspace yet.</p>}
  </div>;
}

function CloudProfileRemovalDialog({ profile, onClose, onRemove }: { profile: AvailableProfile; onClose: () => void; onRemove: (profile: AvailableProfile, scope: CloudProfileRemovalScope, confirmation: string) => Promise<string | null> }) {
  const [confirmation, setConfirmation] = useState('');
  const [scope, setScope] = useState<CloudProfileRemovalScope>('device');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phrase = `REMOVE ${profile.studentId}`;
  return <Dialog as="form" className="editor-dialog confirmation-dialog cloud-profile-removal-dialog" titleId="cloud-profile-remove-title" descriptionId="cloud-profile-remove-description" initialFocusSelector=".profile-removal-scope" closeOnBackdrop={!busy} closeOnEscape={!busy} onClose={onClose} onSubmit={async (event) => { event.preventDefault(); if (confirmation !== phrase || busy) return; setBusy(true); setError(null); const failure = await onRemove(profile, scope, confirmation); setBusy(false); if (failure) setError(failure); }}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
    <span className="eyebrow">Profile removal</span>
    <h2 id="cloud-profile-remove-title">Remove {profile.label}?</h2>
    <p id="cloud-profile-remove-description">Choose exactly where student ID {profile.studentId} should be removed.</p>
    <div className="profile-removal-scopes" role="radiogroup" aria-label="Profile removal scope">
      <button className={`profile-removal-scope${scope === 'device' ? ' active' : ''}`} type="button" role="radio" aria-checked={scope === 'device'} onClick={() => setScope('device')}><strong>This device only</strong><small>Delete its Local Profile and local records. Keep Cloud available for a later restore.</small></button>
      <button className={`profile-removal-scope danger${scope === 'everywhere' ? ' active' : ''}`} type="button" role="radio" aria-checked={scope === 'everywhere'} onClick={() => setScope('everywhere')}><strong>Everywhere</strong><small>Delete the Cloud Profile and records, plus its Local Profile on this device.</small></button>
    </div>
    <label><span>Type <strong>{phrase}</strong> to confirm</span><input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" /></label>
    {error && <div className="inline-error" role="alert">{error}</div>}
    <div className="confirmation-actions"><button className="secondary-button" type="button" onClick={onClose} disabled={busy}>Keep Profile</button><button className="confirmation-confirm" type="submit" disabled={confirmation !== phrase || busy}>{busy ? 'Removing…' : scope === 'device' ? 'Remove from device' : 'Remove everywhere'}</button></div>
  </Dialog>;
}

const conflictEntityLabels: Partial<Record<SyncConflict['entityType'], string>> = {
  planner_item: 'Planner item',
  course: 'Course',
  planner_attachment: 'Attachment',
  grade_course: 'Grade plan',
  grade_component: 'Coursework component',
  grade_settings: 'Grade settings',
  manual_session: 'Manual class',
  result_term_label: 'Semester label',
  class_session: 'Class session',
  attendance_receipt: 'Attendance record',
  attendance_course_summary: 'Attendance summary',
  attendance_type_total: 'Attendance total',
  attendance_detail_record: 'Attendance detail',
  official_result_term: 'Official result',
  official_result_course: 'Official course result',
  exam_timetable_record: 'Exam timetable',
};

function conflictFieldLabel(field: string): string {
  const labels: Record<string, string> = {
    courseCode: 'Course code', courseName: 'Course name', dueDate: 'Due date', dueTime: 'Due time',
    targetPercent: 'Target mark', finalExamWeight: 'Final exam weight', projectedFinalPercent: 'Expected final',
    submissionUrl: 'Submission link', pinnedAt: 'Pinned', deletedAt: 'Record', updatedAt: 'Last updated',
  };
  return labels[field] ?? field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (value) => value.toUpperCase());
}

function conflictFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not set';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.map(conflictFieldValue).join(', ') : 'None';
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  if (['planned', 'started', 'submitted', 'graded'].includes(text)) return text[0].toUpperCase() + text.slice(1);
  return text;
}

function CloudConflictDialog({ conflict, index, total, busy, onClose, onResolve }: {
  conflict: SyncConflict;
  index: number;
  total: number;
  busy: boolean;
  onClose: () => void;
  onResolve: (resolution: SyncConflictResolution) => void;
}) {
  const title = String(conflict.localPayload.title ?? conflict.cloudPayload.title ?? conflict.localPayload.courseName ?? conflict.cloudPayload.courseName ?? conflict.localPayload.courseCode ?? conflict.cloudPayload.courseCode ?? conflict.entityId);
  const fields = conflict.changedFields.length ? conflict.changedFields : ['Record'];

  return <Dialog as="section" className="editor-dialog cloud-conflict-dialog" titleId="cloud-conflict-title" descriptionId="cloud-conflict-description" initialFocusSelector=".cloud-conflict-safe" closeOnBackdrop={!busy} closeOnEscape={!busy} onClose={onClose}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
    <span className="eyebrow">Sync decision · {index} of {total}</span>
    <h2 id="cloud-conflict-title">Choose which version to keep</h2>
    <p id="cloud-conflict-description" className="form-intro">The same {conflictEntityLabels[conflict.entityType]?.toLowerCase() ?? 'record'} was changed in two places before they could synchronize.</p>
    <div className="cloud-conflict-record"><small>{conflictEntityLabels[conflict.entityType] ?? 'Academic record'}</small><strong>{title}</strong></div>
    <div className="cloud-conflict-comparison" aria-label="Conflicting record values">
      <div className="cloud-conflict-column"><span className="cloud-conflict-column-label">Tendo Cloud</span>{fields.map((field) => <div key={field}><small>{conflictFieldLabel(field)}</small><strong>{field === 'deletedAt' && conflict.operation === 'delete' ? 'Keep record' : conflictFieldValue(conflict.cloudPayload[field])}</strong></div>)}</div>
      <div className="cloud-conflict-column is-local"><span className="cloud-conflict-column-label">This device</span>{fields.map((field) => <div key={field}><small>{conflictFieldLabel(field)}</small><strong>{field === 'deletedAt' && conflict.operation === 'delete' ? 'Delete record' : conflictFieldValue(conflict.localPayload[field])}</strong></div>)}</div>
    </div>
    <footer className="cloud-conflict-actions"><button className="secondary-button cloud-conflict-safe" type="button" onClick={() => onResolve('cloud')} disabled={busy}>Use Cloud version</button><button className="primary-button" type="button" onClick={() => onResolve('local')} disabled={busy}>{busy ? 'Saving decision…' : 'Keep this device'}</button></footer>
  </Dialog>;
}

function CloudDestructiveDialog({ action, busy, onClose, onSubmit }: { action: DestructiveAction; busy: boolean; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void | Promise<void> }) {
  const copy: Record<DestructiveAction, { title: string; description: string; phrase: string; password: boolean; button: string }> = {
    use_cloud: { title: 'Use Cloud on this device?', description: 'Every local Profile and record on this installation will be erased and rebuilt from Cloud.', phrase: 'RESET TENDO', password: false, button: 'Erase device and use Cloud' },
    replace_cloud: { title: 'Replace the Cloud workspace?', description: 'This device will become the new Cloud generation. Every older connected installation will reset when it reconnects.', phrase: 'REPLACE CLOUD DATA', password: true, button: 'Replace Cloud with this device' },
    reset_device: { title: 'Reset this device?', description: 'All local Profiles, credentials, records, settings, and Cloud binding will be erased. Cloud remains unchanged.', phrase: 'RESET TENDO', password: false, button: 'Reset this device' },
    erase_cloud: { title: 'Erase the Cloud workspace?', description: 'All Cloud data for this account will be erased. Every connected installation will reset when it reconnects. The Cloud login remains available.', phrase: 'ERASE CLOUD DATA', password: true, button: 'Erase Cloud workspace' },
  };
  const current = copy[action];
  return <Dialog as="form" className="editor-dialog confirmation-dialog cloud-destructive-dialog" titleId="cloud-destructive-title" descriptionId="cloud-destructive-description" initialFocusSelector="input" closeOnBackdrop={!busy} closeOnEscape={!busy} onClose={onClose} onSubmit={onSubmit}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
    <span className="eyebrow">Verified destructive action</span>
    <h2 id="cloud-destructive-title">{current.title}</h2>
    <p id="cloud-destructive-description">{current.description}</p>
    {current.password && <label><span>Tendo Cloud password</span><input type="password" name="password" autoComplete="current-password" required /></label>}
    <label><span>Type <strong>{current.phrase}</strong> to confirm</span><input name="confirmation" autoComplete="off" required /></label>
    <div className="confirmation-actions"><button className="secondary-button" type="button" onClick={onClose} disabled={busy}>Keep everything</button><button className="primary-button planner-remove-button" type="submit" disabled={busy}>{busy ? 'Working…' : current.button}</button></div>
  </Dialog>;
}
