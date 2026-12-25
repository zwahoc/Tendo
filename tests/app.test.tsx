import { act, fireEvent, render as testingRender, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/renderer/App';
import { CampusDetectionSettings } from '../src/renderer/CampusDetectionSettings';
import { CloudSettingsDialog } from '../src/renderer/CloudSettingsDialog';
import { NotificationSettingsDialog } from '../src/renderer/NotificationSettingsDialog';
import { ToastProvider } from '../src/renderer/ToastProvider';
import { demoDashboard, demoMonitoring } from '../src/renderer/demo';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../src/shared/reminder-preferences';
import type { AccountSummary, ClassSession, CloudStatus, NotificationNavigation, TendoApi } from '../src/shared/contracts';

function render(ui: ReactElement) {
  return testingRender(ui.type === App ? <ToastProvider>{ui}</ToastProvider> : ui);
}

function api(): TendoApi {
  return {
    bootstrap: vi.fn().mockResolvedValue({
      ok: true,
      data: { accounts: [], selectedAccountId: null, dashboard: null },
    }),
    login: vi.fn(),
    selectAccount: vi.fn(),
    refreshDashboard: vi.fn().mockResolvedValue({ ok: true, data: demoDashboard }),
    refreshProfile: vi.fn().mockResolvedValue({ ok: true, data: { dashboard: demoDashboard, issues: [] } }),
    submitAttendance: vi.fn(),
    logout: vi.fn(),
    completeDeviceIdentity: vi.fn(),
    getMonitoring: vi.fn().mockResolvedValue({ ok: true, data: demoMonitoring }),
    listCourses: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    listSemesters: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    getSemesterArchive: vi.fn().mockResolvedValue({ ok: false, code: 'VALIDATION', message: 'Unavailable' }),
    closeSemester: vi.fn(),
    getExamTimetable: vi.fn().mockResolvedValue({ ok: true, data: { accountId: demoDashboard.account.id, availability: 'pending', sessionDescription: null, candidateIndex: null, records: [], lastAttemptedAt: null, lastSuccessfulAt: null, message: null } }),
    getCampusDetection: vi.fn().mockResolvedValue({ ok: true, data: false }),
    setCampusDetection: vi.fn().mockImplementation(async (_id, enabled) => ({ ok: true, data: enabled })),
    getNotificationPreferences: vi.fn().mockResolvedValue({ ok: true, data: DEFAULT_NOTIFICATION_PREFERENCES }),
    saveNotificationPreferences: vi.fn().mockResolvedValue({ ok: true, data: DEFAULT_NOTIFICATION_PREFERENCES }),
    getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: false, gemmaFallbackEnabled: false } }),
    getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false, dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
    savePaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false, dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
    listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
    listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
    markPaBriefRead: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    savePaApiKey: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
    checkPaApiKey: vi.fn().mockResolvedValue({ ok: true, data: { modelId: 'gemini-3.5-flash-lite' } }),
    setPaGemmaFallback: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: false, gemmaFallbackEnabled: true } }),
    getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
    connectPaGoogle: vi.fn(),
    refreshPaGoogleCalendars: vi.fn(),
    selectPaGoogleCalendars: vi.fn(),
    refreshPaGoogleEvents: vi.fn(),
    disconnectPaGoogle: vi.fn(),
    saveLocalCourse: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    consumeNotificationNavigation: vi.fn().mockResolvedValue(null),
    onNotificationNavigation: vi.fn().mockReturnValue(() => {}),
    onCloudDataChanged: vi.fn().mockReturnValue(() => {}),
    onCloudReset: vi.fn().mockReturnValue(() => {}),
    getCloudStatus: vi.fn().mockResolvedValue({
      ok: true,
      data: {
        configured: false,
        configuration: null,
        schemaState: 'unchecked',
        schemaVersion: null,
        requiredSchemaVersion: 6,
        accountState: 'signed_out',
        email: null,
        userId: null,
        linkedAccountIds: [],
        message: null,
      },
    }),
    configureCloud: vi.fn(),
    clearCloudConfiguration: vi.fn(),
    signUpCloud: vi.fn(),
    signInCloud: vi.fn(),
    signOutCloud: vi.fn(),
    linkCloudTarumtProfile: vi.fn(),
    removeCloudTarumtProfile: vi.fn(),
    syncCloudNow: vi.fn(),
    listCloudConflicts: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    resolveCloudConflict: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    pauseCloudSync: vi.fn(),
    resumeCloudSync: vi.fn(),
    useCloudOnDevice: vi.fn(),
    replaceCloudWithDevice: vi.fn(),
    resetThisDevice: vi.fn(),
    eraseCloudWorkspace: vi.fn(),
    copyCloudSetupSql: vi.fn(),
    openCloudSqlEditor: vi.fn(),
  } as unknown as TendoApi;
}

describe('Punchcard renderer', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'tendo', { value: api(), configurable: true });
  });

  afterEach(() => vi.restoreAllMocks());

  it('opens on the local account invitation', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: /know every class/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /student id and password/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /preview with demo data/i })).toBeEnabled();
  });

  it('uses the header refresh as a full current-Profile refresh', async () => {
    const user = userEvent.setup();
    const liveDashboard = { ...demoDashboard, isDemo: false };
    const refreshApi = api();
    vi.mocked(refreshApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [liveDashboard.account], selectedAccountId: liveDashboard.account.id, dashboard: liveDashboard } });
    vi.mocked(refreshApi.refreshDashboard).mockResolvedValue({ ok: true, data: liveDashboard });
    vi.mocked(refreshApi.refreshProfile).mockResolvedValue({ ok: true, data: { dashboard: liveDashboard, issues: [] } });
    Object.defineProperty(window, 'tendo', { value: refreshApi, configurable: true });
    render(<App />);

    const button = await screen.findByRole('button', { name: 'Refresh current Profile' });
    await waitFor(() => expect(button).toBeEnabled());
    vi.mocked(refreshApi.refreshDashboard).mockClear();
    await user.click(button);

    await waitFor(() => expect(refreshApi.refreshProfile).toHaveBeenCalledWith(liveDashboard.account.id));
    expect(refreshApi.refreshDashboard).not.toHaveBeenCalled();
    expect(await screen.findByText('Current Profile refreshed.')).toBeInTheDocument();
  });

  it('keeps the semester and Profile menus exclusive and closes them outside', async () => {
    const user = userEvent.setup();
    const liveDashboard = { ...demoDashboard, isDemo: false };
    const headerApi = api();
    vi.mocked(headerApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [liveDashboard.account], selectedAccountId: liveDashboard.account.id, dashboard: liveDashboard } });
    vi.mocked(headerApi.refreshDashboard).mockResolvedValue({ ok: true, data: liveDashboard });
    vi.mocked(headerApi.listSemesters).mockResolvedValue({ ok: true, data: [{
      id: 'semester-current', accountId: liveDashboard.account.id, label: 'Current semester', sessionKey: null,
      status: 'current', createdAt: '2026-09-01T00:00:00.000Z', closedAt: null, updatedAt: '2026-09-01T00:00:00.000Z',
    }] });
    Object.defineProperty(window, 'tendo', { value: headerApi, configurable: true });
    render(<App />);

    const semester = await screen.findByRole('button', { name: /choose semester/i });
    const profile = screen.getByRole('button', { name: 'Current account' });
    await user.click(semester);
    expect(semester).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /^manage semesters/i })).toBeInTheDocument();
    await user.click(profile);
    expect(semester).toHaveAttribute('aria-expanded', 'false');
    expect(profile).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: /^manage semesters/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('navigation', { name: 'Main navigation' }));
    expect(profile).toHaveAttribute('aria-expanded', 'false');

    await user.click(profile);
    await user.click(semester);
    expect(profile).toHaveAttribute('aria-expanded', 'false');
    expect(semester).toHaveAttribute('aria-expanded', 'true');
    expect(document.body.querySelector(':scope > .semester-selector-menu')).toBeInTheDocument();
    await user.click(screen.getByRole('navigation', { name: 'Main navigation' }));
    expect(semester).toHaveAttribute('aria-expanded', 'false');
  });

  it('warns before enabling campus detection and allows immediate opt-out', async () => {
    const user = userEvent.setup();
    const onDisabled = vi.fn();
    render(<CampusDetectionSettings accountId="local" onDisabled={onDisabled} />);
    const toggle = screen.getByRole('checkbox', { name: 'Detect campus network' });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(screen.getByRole('dialog')).toHaveTextContent(/session token.*TLS certificate/);
    await user.click(screen.getByRole('button', { name: 'Keep off' }));
    expect(window.tendo.setCampusDetection).not.toHaveBeenCalled();
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: 'Enable detection' }));
    expect(window.tendo.setCampusDetection).toHaveBeenCalledWith('local', true);
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(window.tendo.setCampusDetection).toHaveBeenLastCalledWith('local', false);
    expect(onDisabled).toHaveBeenCalledOnce();
    expect(toggle).not.toBeChecked();
  });

  it('closes notification settings after a successful save', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    testingRender(<ToastProvider><NotificationSettingsDialog accountId="profile-1" onClose={onClose} /></ToastProvider>);

    await user.click(await screen.findByRole('button', { name: 'Save notification settings' }));

    await waitFor(() => expect(window.tendo.saveNotificationPreferences).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps notification settings open when saving fails', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const failingApi = api();
    vi.mocked(failingApi.saveNotificationPreferences).mockResolvedValue({ ok: false, code: 'INTERNAL', message: 'Could not save notification settings.' });
    Object.defineProperty(window, 'tendo', { value: failingApi, configurable: true });
    testingRender(<ToastProvider><NotificationSettingsDialog accountId="profile-1" onClose={onClose} /></ToastProvider>);

    await user.click(await screen.findByRole('button', { name: 'Save notification settings' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save notification settings.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers Cloud connection before the first TARUMT login', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /continue with tendo cloud/i }));
    expect(await screen.findByRole('heading', { name: 'Tendo Cloud' })).toBeInTheDocument();
  });

  it('offers optional runtime Cloud configuration without requiring a TARUMT logout', async () => {
    render(<CloudSettingsDialog account={demoDashboard.account} onClose={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Tendo Cloud' })).toBeInTheDocument();
    expect(screen.getByLabelText('Project URL')).toHaveAttribute('placeholder', 'https://your-project-ref.supabase.co');
    expect(screen.getByLabelText('Publishable key')).toHaveAttribute('placeholder', 'sb_publishable_…');
    expect(screen.getByText(/continues working locally/i)).toBeInTheDocument();
  });

  it('makes long-running Cloud project checks visible', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    type ConfigurationResult = Awaited<ReturnType<TendoApi['configureCloud']>>;
    let finishConfiguration: (value: ConfigurationResult) => void = () => { throw new Error('Configuration resolver was not initialized.'); };
    const pendingConfiguration = new Promise<ConfigurationResult>((resolve) => { finishConfiguration = resolve; });
    vi.mocked(cloudApi.configureCloud).mockReturnValue(pendingConfiguration);
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });

    render(<CloudSettingsDialog account={demoDashboard.account} onClose={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Project URL'), { target: { value: 'https://example.supabase.co' } });
    fireEvent.change(screen.getByLabelText('Publishable key'), { target: { value: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' } });
    await user.click(screen.getByRole('button', { name: 'Connect project' }));

    expect(screen.getByRole('status')).toHaveTextContent('Checking project');
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    finishConfiguration({
      ok: true,
      data: {
        configured: true,
        configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' },
        schemaState: 'unprepared', schemaVersion: null, requiredSchemaVersion: 6,
        accountState: 'signed_out', email: null, userId: null, linkedAccountIds: [], message: 'Setup required.',
      },
    });
    expect(await screen.findByRole('button', { name: 'Copy setup SQL' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open SQL Editor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verified' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Project URL'), { target: { value: 'https://changed.supabase.co' } });
    expect(screen.getByRole('button', { name: 'Check project' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Copy setup SQL' })).not.toBeInTheDocument();
  });

  it('replaces Cloud sign-out with Pause sync after installation binding', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const boundStatus = {
      configured: true,
      configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' as const },
      schemaState: 'ready' as const,
      schemaVersion: 6,
      requiredSchemaVersion: 6,
      accountState: 'signed_in' as const,
      email: 'owner@example.test',
      userId: '10000000-0000-4000-8000-000000000001',
      linkedAccountIds: [demoDashboard.account.id],
      binding: {
        projectUrl: 'https://example.supabase.co', projectRef: 'example',
        cloudUserId: '10000000-0000-4000-8000-000000000001', email: 'owner@example.test',
        cloudDeviceId: '30000000-0000-4000-8000-000000000001', generation: 1,
        syncPaused: false, initialCloudRestore: false, boundAt: '2026-08-25T00:00:00.000Z',
      },
      syncPaused: false,
      generation: 1,
      message: null,
    };
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({ ok: true, data: boundStatus });
    vi.mocked(cloudApi.pauseCloudSync).mockResolvedValue({ ok: true, data: { ...boundStatus, syncPaused: true, binding: { ...boundStatus.binding, syncPaused: true } } });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });
    render(<CloudSettingsDialog account={demoDashboard.account} onClose={() => {}} />);
    const pause = await screen.findByRole('button', { name: 'Pause sync' });
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument();
    await user.click(pause);
    expect(await screen.findByRole('button', { name: 'Resume sync' })).toBeInTheDocument();
  });

  it('reviews conflicting values and lets the user keep the Cloud version', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const accountId = demoDashboard.account.id;
    const conflict = {
      id: '60000000-0000-4000-8000-000000000001',
      mutationId: '40000000-0000-4000-8000-000000000001',
      accountId,
      entityType: 'planner_item' as const,
      entityId: 'planner-1',
      operation: 'update' as const,
      baseRevision: 1,
      cloudRevision: 2,
      changedFields: ['status'],
      localPayload: { title: 'Architecture report', status: 'started' },
      cloudPayload: { title: 'Architecture report', status: 'submitted' },
      status: 'pending' as const,
      createdAt: '2026-08-25T00:00:00.000Z',
      resolvedAt: null,
    };
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({
      ok: true,
      data: {
        configured: true,
        configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' },
        schemaState: 'ready', schemaVersion: 8, requiredSchemaVersion: 8,
        accountState: 'signed_in', email: 'owner@example.test', userId: 'cloud-owner',
        linkedAccountIds: [accountId], realtimeState: 'connected', message: null,
        binding: {
          projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId: 'cloud-owner',
          email: 'owner@example.test', cloudDeviceId: 'device', generation: 1, syncPaused: false,
          initialCloudRestore: false, boundAt: '2026-08-25T00:00:00.000Z',
        },
      },
    });
    vi.mocked(cloudApi.listCloudConflicts).mockResolvedValue({ ok: true, data: [conflict] });
    vi.mocked(cloudApi.resolveCloudConflict).mockResolvedValue({ ok: true, data: [] });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });

    render(<CloudSettingsDialog account={demoDashboard.account} onClose={() => {}} />);
    expect(await screen.findByText('One sync decision needed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review' }));

    const review = screen.getByRole('dialog', { name: 'Choose which version to keep' });
    expect(review).toHaveAccessibleDescription(/same planner item was changed/i);
    expect(within(review).getByText('Architecture report')).toBeInTheDocument();
    expect(within(review).getByText('Submitted')).toBeInTheDocument();
    expect(within(review).getByText('Started')).toBeInTheDocument();
    expect(within(review).getByRole('button', { name: 'Use Cloud version' })).toHaveFocus();

    await user.click(within(review).getByRole('button', { name: 'Use Cloud version' }));
    expect(cloudApi.resolveCloudConflict).toHaveBeenCalledWith(accountId, conflict.id, 'cloud');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose which version to keep' })).not.toBeInTheDocument());
    expect(screen.getByText('Cloud version kept on this device.')).toBeInTheDocument();
  });

  it('makes a local delete-versus-edit decision explicit before applying it', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const accountId = demoDashboard.account.id;
    const conflict = {
      id: '60000000-0000-4000-8000-000000000002', mutationId: 'mutation', accountId,
      entityType: 'grade_course' as const, entityId: 'grade-plan', operation: 'delete' as const,
      baseRevision: 1, cloudRevision: 2, changedFields: ['deletedAt'],
      localPayload: { deletedAt: '2026-08-25T00:00:00.000Z' },
      cloudPayload: { courseName: 'Security' }, status: 'pending' as const,
      createdAt: '2026-08-25T00:00:00.000Z', resolvedAt: null,
    };
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({
      ok: true,
      data: {
        configured: true, configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' },
        schemaState: 'ready', schemaVersion: 8, requiredSchemaVersion: 8, accountState: 'signed_in',
        email: 'owner@example.test', userId: 'cloud-owner', linkedAccountIds: [accountId], message: null,
      },
    });
    vi.mocked(cloudApi.listCloudConflicts).mockResolvedValue({ ok: true, data: [conflict] });
    vi.mocked(cloudApi.resolveCloudConflict).mockResolvedValue({ ok: true, data: [] });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });

    render(<CloudSettingsDialog account={demoDashboard.account} onClose={() => {}} />);
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    const review = screen.getByRole('dialog', { name: 'Choose which version to keep' });
    expect(within(review).getByText('Keep record')).toBeInTheDocument();
    expect(within(review).getByText('Delete record')).toBeInTheDocument();
    await user.click(within(review).getByRole('button', { name: 'Keep this device' }));
    expect(cloudApi.resolveCloudConflict).toHaveBeenCalledWith(accountId, conflict.id, 'local');
  });

  it('requires an explicit whole-workspace source choice when both sides contain data', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const status: CloudStatus = {
      configured: true,
      configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' as const },
      schemaState: 'ready' as const, schemaVersion: 6, requiredSchemaVersion: 6,
      accountState: 'signed_in' as const, email: 'owner@example.test', userId: 'user',
      linkedAccountIds: [], syncPaused: false, generation: 1, message: null,
      binding: { projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId: 'user', email: 'owner@example.test', cloudDeviceId: 'device', generation: 1, syncPaused: false, initialCloudRestore: false, boundAt: '2026-08-25' },
      initialSelectionRequired: true, localRecordCount: 10, cloudRecordCount: 12,
    };
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({ ok: true, data: status });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });
    render(<CloudSettingsDialog account={demoDashboard.account} onClose={() => {}} />);
    await user.click(await screen.findByRole('button', { name: /use cloud on this device/i }));
    const destructive = screen.getByRole('dialog', { name: /use cloud on this device/i });
    expect(within(destructive).getByText('RESET TENDO')).toBeInTheDocument();
    expect(within(destructive).getByRole('button', { name: /erase device and use cloud/i })).toBeInTheDocument();
  });

  it('keeps select-all inside editable fields instead of selecting the interface', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: /know every class/i });

    const pageSelectAll = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(pageSelectAll);
    expect(pageSelectAll.defaultPrevented).toBe(true);

    const studentId = screen.getByLabelText('Student ID');
    const fieldSelectAll = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true });
    studentId.dispatchEvent(fieldSelectAll);
    expect(fieldSelectAll.defaultPrevented).toBe(false);
  });

  it('offers saved accounts as a real login choice', async () => {
    const user = userEvent.setup();
    const savedAccount: AccountSummary = {
      ...demoDashboard.account,
      id: '10000000-0000-4000-8000-000000000001',
      label: 'Alex · Main',
      studentId: '24WMR12345',
      sessionState: 'logged_out',
    };
    const savedApi = api();
    vi.mocked(savedApi.bootstrap).mockResolvedValue({
      ok: true,
      data: { accounts: [savedAccount], selectedAccountId: null, dashboard: null },
    });
    vi.mocked(savedApi.selectAccount).mockResolvedValue({
      ok: true,
      data: { ...demoDashboard, account: savedAccount, isDemo: false },
    });
    Object.defineProperty(window, 'tendo', { value: savedApi, configurable: true });

    render(<App />);
    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    const loginButton = screen.getByRole('button', { name: /log in as alex · main/i });
    await user.click(loginButton);

    expect(savedApi.selectAccount).toHaveBeenCalledWith(savedAccount.id);
    expect(await screen.findByRole('heading', { name: new RegExp(savedAccount.label, 'i') })).toBeInTheDocument();
  });

  it('shows login progress only on the selected saved Profile', async () => {
    const user = userEvent.setup();
    const accounts = ['Alex', 'Blair', 'Casey', 'Drew'].map((label, index) => ({
      ...demoDashboard.account,
      id: `10000000-0000-4000-8000-00000000000${index + 1}`,
      label,
      studentId: `TEST-ROSTER-${index}`,
      sessionState: 'logged_out' as const,
    }));
    const savedApi = api();
    let finishLogin: (value: Awaited<ReturnType<TendoApi['selectAccount']>>) => void = () => {};
    vi.mocked(savedApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts, selectedAccountId: null, dashboard: null } });
    vi.mocked(savedApi.selectAccount).mockReturnValue(new Promise((resolve) => { finishLogin = resolve; }));
    Object.defineProperty(window, 'tendo', { value: savedApi, configurable: true });
    render(<App />);

    const alex = await screen.findByRole('button', { name: 'Log in as Alex' });
    const blair = screen.getByRole('button', { name: 'Log in as Blair' });
    await user.click(blair);

    expect(within(blair).getByText('Logging in…')).toBeInTheDocument();
    expect(within(alex).getByText('Log in →')).toBeInTheDocument();
    finishLogin({ ok: false, code: 'AUTHENTICATION', message: 'Test rejection' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Test rejection');
  });

  it('returns to saved Profiles as soon as first-time Cloud import completes', async () => {
    const user = userEvent.setup();
    const imported = { ...demoDashboard.account, id: '20000000-0000-4000-8000-000000000001', label: 'Imported Alex', studentId: 'TEST-STUDENT-01', sessionState: 'cloud_locked' as const };
    const cloudApi = api();
    vi.mocked(cloudApi.bootstrap)
      .mockResolvedValueOnce({ ok: true, data: { accounts: [], selectedAccountId: null, dashboard: null } })
      .mockResolvedValue({ ok: true, data: { accounts: [imported], selectedAccountId: null, dashboard: null } });
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({ ok: true, data: {
      configured: true, configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' },
      schemaState: 'ready', schemaVersion: 9, requiredSchemaVersion: 9, accountState: 'signed_out', email: null, userId: null, linkedAccountIds: [], message: null,
      availableProfiles: [],
    } });
    vi.mocked(cloudApi.signInCloud).mockResolvedValue({ ok: true, data: {
      configured: true, configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' },
      schemaState: 'ready', schemaVersion: 9, requiredSchemaVersion: 9, accountState: 'signed_in', email: 'owner@example.test', userId: 'user', linkedAccountIds: [], message: null,
      availableProfiles: [{ id: 'profile', studentId: imported.studentId, label: imported.label, fullName: null, preferredDeviceId: null, preferredDeviceModel: null }],
    } });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /continue with tendo cloud/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Tendo Cloud' });
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'owner@example.test' } });
    fireEvent.change(within(dialog).getByLabelText('Tendo Cloud password'), { target: { value: 'password123' } });
    const authForm = within(dialog).getByLabelText('Email').closest('form')!;
    await user.click(authForm.querySelector<HTMLButtonElement>('button[type="submit"]')!);

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unlock Imported Alex' })).toBeInTheDocument();
  });

  it('keeps Cloud settings open when a previously authenticated session is revisited', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const imported = { ...demoDashboard.account, id: '20000000-0000-4000-8000-000000000001', label: 'Imported Alex', studentId: 'TEST-STUDENT-01', sessionState: 'cloud_locked' as const };
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({ ok: true, data: {
      configured: true, configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' },
      schemaState: 'ready', schemaVersion: 9, requiredSchemaVersion: 9, accountState: 'signed_in', email: 'owner@example.test', userId: 'user', linkedAccountIds: [], message: null,
      availableProfiles: [{ id: 'profile', studentId: imported.studentId, label: imported.label, fullName: null, preferredDeviceId: null, preferredDeviceModel: null }],
    } });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /continue with tendo cloud/i }));

    expect(await screen.findByRole('dialog', { name: 'Tendo Cloud' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).not.toBeInTheDocument();
  });

  it('renders imported Cloud Profiles as a scrollable card roster and requires typed removal confirmation', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const profiles = ['Alex', 'Blair', 'Casey', 'Drew'].map((label, index) => ({ id: `profile-${index}`, studentId: `TEST-ROSTER-${index}`, label, fullName: null, preferredDeviceId: null, preferredDeviceModel: null }));
    const status: CloudStatus = {
      configured: true, configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' },
      schemaState: 'ready', schemaVersion: 9, requiredSchemaVersion: 9, accountState: 'signed_in', email: 'owner@example.test', userId: 'user', linkedAccountIds: [], message: null, availableProfiles: profiles,
    };
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({ ok: true, data: status });
    vi.mocked(cloudApi.removeCloudTarumtProfile).mockResolvedValue({ ok: true, data: { ...status, availableProfiles: profiles.slice(1) } });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });
    render(<CloudSettingsDialog onClose={() => {}} />);

    expect(await screen.findByText('Supabase PostgreSQL Database ready')).toBeInTheDocument();
    expect(screen.queryByText(/schema 9/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(4);
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    const removal = screen.getByRole('dialog', { name: 'Remove Alex?' });
    await user.type(within(removal).getByRole('textbox'), `REMOVE ${profiles[0].studentId}`);
    await user.click(within(removal).getByRole('button', { name: 'Remove from device' }));
    expect(cloudApi.removeCloudTarumtProfile).toHaveBeenCalledWith({ profileId: profiles[0].id, scope: 'device', confirmation: `REMOVE ${profiles[0].studentId}` });

    await user.click((await screen.findAllByRole('button', { name: 'Remove' }))[0]);
    const everywhereRemoval = screen.getByRole('dialog', { name: 'Remove Blair?' });
    await user.click(within(everywhereRemoval).getByRole('radio', { name: /everywhere/i }));
    await user.type(within(everywhereRemoval).getByRole('textbox'), `REMOVE ${profiles[1].studentId}`);
    await user.click(within(everywhereRemoval).getByRole('button', { name: 'Remove everywhere' }));
    expect(cloudApi.removeCloudTarumtProfile).toHaveBeenLastCalledWith({ profileId: profiles[1].id, scope: 'everywhere', confirmation: `REMOVE ${profiles[1].studentId}` });
  });

  it('opens a password-only unlock form for a Cloud-imported Profile', async () => {
    const user = userEvent.setup();
    const lockedAccount: AccountSummary = {
      ...demoDashboard.account,
      id: '20000000-0000-4000-8000-000000000001',
      label: 'Alex Cloud',
      studentId: 'TEST-STUDENT-01',
      deviceId: 'RESTORED-DEVICE',
      deviceModel: 'iPhone 15',
      sessionState: 'cloud_locked',
    };
    const lockedApi = api();
    vi.mocked(lockedApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [lockedAccount], selectedAccountId: null, dashboard: null } });
    Object.defineProperty(window, 'tendo', { value: lockedApi, configurable: true });
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /unlock alex cloud/i }));
    expect(screen.getByRole('heading', { name: 'Alex Cloud' })).toBeInTheDocument();
    expect(screen.getByLabelText('Student ID')).toHaveValue('TEST-STUDENT-01');
    expect(screen.getByLabelText('Student ID')).toHaveAttribute('readonly');
    await user.click(screen.getByRole('button', { name: /show local account options/i }));
    expect(screen.getByLabelText(/device id/i)).toHaveValue('RESTORED-DEVICE');
    expect(screen.getByLabelText(/device model/i)).toHaveValue('iPhone 15');
  });

  it('opens attendance entry with class context from a notification click', async () => {
    const user = userEvent.setup();
    let listener: ((navigation: NotificationNavigation) => void) | null = null;
    const notificationApi = api();
    vi.mocked(notificationApi.onNotificationNavigation).mockImplementation((next) => {
      listener = next;
      return () => {};
    });
    Object.defineProperty(window, 'tendo', { value: notificationApi, configurable: true });
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));
    act(() => listener?.({
      screen: 'courses', action: 'attendance_entry', accountId: demoDashboard.account.id,
      sessionId: 'demo-plan-session-7', courseCode: 'BACS2063', courseName: 'Software Engineering',
      classType: 'lecture', startsAt: '2026-08-10T09:00:00+08:00', endsAt: '2026-08-10T11:00:00+08:00',
    }));
    expect(await screen.findByRole('dialog', { name: /take attendance/i })).toHaveTextContent('BACS2063 · Software Engineering');
  });

  it('opens future Schedule Desk classes in the attendance detail modal', async () => {
    const user = userEvent.setup();
    const now = new Date('2026-08-12T10:00:00+08:00').valueOf();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now);
    const session: ClassSession = {
      ...demoMonitoring.sessions[0], id: 'future-desk-session', status: 'scheduled', takenAt: null,
      startsAt: '2026-08-12T13:00:00+08:00', endsAt: '2026-08-12T14:00:00+08:00',
    };
    const liveDashboard = { ...demoDashboard, isDemo: false, today: [] };
    const scheduleApi = api();
    vi.mocked(scheduleApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [liveDashboard.account], selectedAccountId: null, dashboard: liveDashboard } });
    vi.mocked(scheduleApi.getMonitoring).mockResolvedValue({ ok: true, data: { ...demoMonitoring, source: 'live', sessions: [session], courses: [{ ...demoMonitoring.courses[0], sessions: [session] }] } });
    Object.defineProperty(window, 'tendo', { value: scheduleApi, configurable: true });

    render(<App />);
    await user.click(await screen.findByRole('button', { name: /view attendance details for/i }, { timeout: 8_000 }));
    const dialog = screen.getByRole('dialog', { name: /upcoming|unconfirmed/i });
    expect(dialog).toHaveTextContent(session.courseCode);
    expect(dialog).toHaveTextContent(session.venue);
    dateNow.mockRestore();
  });

  it('opens attendance entry from an active unpunched Schedule Desk class', async () => {
    const user = userEvent.setup();
    const now = new Date('2026-08-12T13:30:00+08:00').valueOf();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now);
    const session: ClassSession = {
      ...demoMonitoring.sessions[0], id: 'active-desk-session', status: 'scheduled', takenAt: null,
      startsAt: '2026-08-12T13:00:00+08:00', endsAt: '2026-08-12T14:00:00+08:00',
    };
    const liveDashboard = { ...demoDashboard, isDemo: false, today: [] };
    const scheduleApi = api();
    vi.mocked(scheduleApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [liveDashboard.account], selectedAccountId: null, dashboard: liveDashboard } });
    vi.mocked(scheduleApi.getMonitoring).mockResolvedValue({ ok: true, data: { ...demoMonitoring, source: 'live', sessions: [session], courses: [{ ...demoMonitoring.courses[0], sessions: [session] }] } });
    Object.defineProperty(window, 'tendo', { value: scheduleApi, configurable: true });

    render(<App />);
    await user.click(await screen.findByRole('button', { name: /take attendance for/i }, { timeout: 8_000 }));
    expect(screen.getByRole('dialog', { name: /take attendance/i })).toHaveTextContent(`${session.courseCode} · ${session.courseName}`);
    dateNow.mockRestore();
  });

  it('opens an active punched Schedule Desk class in the attendance detail modal', async () => {
    const user = userEvent.setup();
    const now = new Date('2026-08-12T13:30:00+08:00').valueOf();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now);
    const session: ClassSession = {
      ...demoMonitoring.sessions[0], id: 'punched-desk-session', status: 'attended',
      startsAt: '2026-08-12T13:00:00+08:00', endsAt: '2026-08-12T14:00:00+08:00', takenAt: '2026-08-12T13:02:00+08:00',
    };
    const liveDashboard = { ...demoDashboard, isDemo: false, today: [] };
    const scheduleApi = api();
    vi.mocked(scheduleApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [liveDashboard.account], selectedAccountId: null, dashboard: liveDashboard } });
    vi.mocked(scheduleApi.getMonitoring).mockResolvedValue({ ok: true, data: { ...demoMonitoring, source: 'live', sessions: [session], courses: [{ ...demoMonitoring.courses[0], sessions: [session] }] } });
    Object.defineProperty(window, 'tendo', { value: scheduleApi, configurable: true });

    render(<App />);
    await user.click(await screen.findByRole('button', { name: /view attendance details for/i }, { timeout: 8_000 }));
    const dialog = screen.getByRole('dialog', { name: 'Present' });
    expect(dialog).toHaveTextContent(session.courseCode);
    expect(dialog).toHaveTextContent('Recorded at');
    dateNow.mockRestore();
  });

  it('requires a one-time choice after login generated an omitted identity', async () => {
    const user = userEvent.setup();
    const blankAccount: AccountSummary = {
      ...demoDashboard.account,
      id: '20000000-0000-4000-8000-000000000001',
      deviceId: 'GENERATED-ID',
      deviceModel: 'MacBook Air',
      deviceIdentitySetupPending: true,
    };
    const generatedAccount = { ...blankAccount, deviceIdentitySetupPending: false };
    const blankDashboard = { ...demoDashboard, account: blankAccount, isDemo: false };
    const completedDashboard = { ...blankDashboard, account: generatedAccount };
    const loginApi = api();
    vi.mocked(loginApi.login).mockResolvedValue({ ok: true, data: blankDashboard });
    vi.mocked(loginApi.completeDeviceIdentity).mockResolvedValue({ ok: true, data: completedDashboard });
    Object.defineProperty(window, 'tendo', { value: loginApi, configurable: true });

    render(<App />);
    await user.type(await screen.findByLabelText('Student ID'), '24WMR12345');
    await user.type(screen.getByLabelText('Password'), 'password');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(await screen.findByRole('heading', { name: /confirm this device/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /keep generated identity/i }));
    expect(loginApi.completeDeviceIdentity).toHaveBeenCalledWith({
      accountId: blankAccount.id,
      keepGenerated: true,
      deviceId: undefined,
      deviceModel: undefined,
    });
    expect(await screen.findByRole('heading', { name: new RegExp(blankAccount.label, 'i') })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /confirm this device/i })).not.toBeInTheDocument();
  });

  it('enters the demo dashboard without calling live APIs', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));

    expect(await screen.findByRole('heading', { name: /demo student/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^courses$/i })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /^planner$/i })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('button', { name: /take attendance/i })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /^planner$/i }));
    expect(screen.getByRole('button', { name: /^planner$/i })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: /^courses$/i })).not.toHaveAttribute('aria-current');
    expect(window.tendo.login).not.toHaveBeenCalled();
  });

  it('guides each workspace with paginated keyboard-accessible help', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));

    const coursesTrigger = screen.getByRole('button', { name: /open courses guide/i });
    await user.click(coursesTrigger);
    let dialog = screen.getByRole('dialog', { name: /using courses/i });
    expect(dialog).toHaveTextContent('1 of 7');
    expect(within(dialog).getByRole('heading', { name: /take attendance/i })).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(dialog).toHaveTextContent('2 of 7');
    expect(within(dialog).getByRole('heading', { name: /read your course punchcards/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /using courses/i })).not.toBeInTheDocument();
    await waitFor(() => expect(coursesTrigger).toHaveFocus());

    await user.click(screen.getByRole('button', { name: /^planner$/i }));
    await user.click(screen.getByRole('button', { name: /open planner guide/i }));
    dialog = screen.getByRole('dialog', { name: /using planner/i });
    expect(dialog).toHaveTextContent('1 of 6');
    expect(within(dialog).getByRole('heading', { name: /see what needs attention next/i })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /go to guide page 6/i }));
    expect(dialog).toHaveTextContent('6 of 6');
    await user.click(within(dialog).getByRole('button', { name: /finish guide/i }));

    await user.click(screen.getByRole('button', { name: /^marks$/i }));
    await user.click(screen.getByRole('button', { name: /open marks guide/i }));
    dialog = screen.getByRole('dialog', { name: /using marks/i });
    expect(dialog).toHaveTextContent('1 of 6');
    expect(within(dialog).getByRole('heading', { name: /create a grade route/i })).toBeInTheDocument();
  });

  it('combines Profile and Cloud management in General settings with its handbook', async () => {
    const user = userEvent.setup();
    const settingsApi = api();
    const account = { ...demoDashboard.account, sessionState: 'active' as const };
    vi.mocked(settingsApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [account], selectedAccountId: null, dashboard: { ...demoDashboard, account, isDemo: false } } });
    Object.defineProperty(window, 'tendo', { value: settingsApi, configurable: true });
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Open General settings' }));
    const settings = screen.getByRole('dialog', { name: 'General settings' });
    expect(within(settings).getByText('Profile settings')).toBeInTheDocument();
    expect(within(settings).getByText('Cloud settings')).toBeInTheDocument();
    expect(within(settings).getByText(/TARUMT may associate API activity/i)).toBeInTheDocument();
    await user.click(within(settings).getByRole('button', { name: 'Open settings guide' }));
    const handbook = screen.getByRole('dialog', { name: 'Profiles and Cloud' });
    expect(handbook).toHaveTextContent('1 of 6');
    expect(within(handbook).getByRole('heading', { name: 'Keep each student separate' })).toBeInTheDocument();
  });

  it('clears the current network indicator when detection is switched off', async () => {
    const user = userEvent.setup();
    const account = demoDashboard.account;
    vi.mocked(window.tendo.bootstrap).mockResolvedValue({ ok: true, data: {
      accounts: [account], selectedAccountId: null, dashboard: { ...demoDashboard, isDemo: false },
    } });
    vi.mocked(window.tendo.getCampusDetection).mockResolvedValue({ ok: true, data: true });
    render(<App />);
    expect(await screen.findByText('Campus Wi-Fi')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open General settings' }));
    const toggle = await screen.findByRole('checkbox', { name: 'Detect campus network', checked: true });
    await user.click(toggle);
    expect(window.tendo.setCampusDetection).toHaveBeenCalledWith(account.id, false);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Network unchecked')).toBeInTheDocument();
    expect(screen.queryByText('Campus Wi-Fi')).not.toBeInTheDocument();
  });

  it('closes General settings when the close button is clicked anywhere in its hit area', async () => {
    const user = userEvent.setup();
    const settingsApi = api();
    const account = { ...demoDashboard.account, sessionState: 'active' as const };
    vi.mocked(settingsApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [account], selectedAccountId: null, dashboard: { ...demoDashboard, account, isDemo: false } } });
    Object.defineProperty(window, 'tendo', { value: settingsApi, configurable: true });
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Open General settings' }));
    const settings = screen.getByRole('dialog', { name: 'General settings' });
    const close = within(settings).getByRole('button', { name: 'Close' });
    expect(close).toHaveClass('dialog-close');
    await user.click(close);
    expect(screen.queryByRole('dialog', { name: 'General settings' })).not.toBeInTheDocument();
  });

  it('uses the header Cloud button as a direct pause control when no decision is waiting', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const account = { ...demoDashboard.account, sessionState: 'active' as const };
    const status = {
      configured: true,
      configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' as const },
      schemaState: 'ready' as const, schemaVersion: 9, requiredSchemaVersion: 9,
      accountState: 'signed_in' as const, email: 'owner@example.test', userId: 'user', linkedAccountIds: [account.id], syncPaused: false, generation: 1, message: null,
      binding: { projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId: 'user', email: 'owner@example.test', cloudDeviceId: 'device', generation: 1, syncPaused: false, initialCloudRestore: false, boundAt: '2026-08-25' },
    };
    vi.mocked(cloudApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [account], selectedAccountId: null, dashboard: { ...demoDashboard, account, isDemo: false } } });
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({ ok: true, data: status });
    vi.mocked(cloudApi.pauseCloudSync).mockResolvedValue({ ok: true, data: { ...status, syncPaused: true, binding: { ...status.binding, syncPaused: true } } });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Pause Cloud sync' }));
    expect(cloudApi.pauseCloudSync).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: 'Synchronization' })).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Synchronization paused');
  });

  it('opens the compact synchronization dialog when the header reports a conflict', async () => {
    const user = userEvent.setup();
    const cloudApi = api();
    const account = { ...demoDashboard.account, sessionState: 'active' as const };
    const conflict = { id: 'conflict-1', mutationId: 'mutation-1', accountId: account.id, entityType: 'planner_item' as const, entityId: 'planner-1', operation: 'update' as const, baseRevision: 1, cloudRevision: 2, changedFields: ['status'], localPayload: { title: 'Report', status: 'started' }, cloudPayload: { title: 'Report', status: 'submitted' }, status: 'pending' as const, createdAt: '2026-08-25', resolvedAt: null };
    const status = {
      configured: true,
      configuration: { projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example', source: 'settings' as const },
      schemaState: 'ready' as const, schemaVersion: 9, requiredSchemaVersion: 9,
      accountState: 'signed_in' as const, email: 'owner@example.test', userId: 'user', linkedAccountIds: [account.id], syncPaused: false, generation: 1, message: null,
      binding: { projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId: 'user', email: 'owner@example.test', cloudDeviceId: 'device', generation: 1, syncPaused: false, initialCloudRestore: false, boundAt: '2026-08-25' },
    };
    vi.mocked(cloudApi.bootstrap).mockResolvedValue({ ok: true, data: { accounts: [account], selectedAccountId: null, dashboard: { ...demoDashboard, account, isDemo: false } } });
    vi.mocked(cloudApi.getCloudStatus).mockResolvedValue({ ok: true, data: status });
    vi.mocked(cloudApi.listCloudConflicts).mockResolvedValue({ ok: true, data: [conflict] });
    Object.defineProperty(window, 'tendo', { value: cloudApi, configurable: true });
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Review 1 Cloud sync decision' }));
    const syncDialog = screen.getByRole('dialog', { name: 'Synchronization' });
    expect(within(syncDialog).getByText('One sync decision needed')).toBeInTheDocument();
    expect(within(syncDialog).queryByText('Private Supabase project')).not.toBeInTheDocument();
  });

  it('shows the exact class date, time, and short type in the Paper Trail', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));

    const paperTrail = screen.getByRole('heading', { name: /recent successful punches/i }).closest('section')!;
    expect(paperTrail).toHaveTextContent('8 Aug 2026');
    expect(paperTrail).toHaveTextContent(/2:00 pm.*4:00 pm/i);
    expect(within(paperTrail).getByLabelText('practical')).toHaveTextContent('P');
    expect(paperTrail).toHaveTextContent('Showing the latest 1 punch');
  });

  it('opens full Paper Trail with only date and L/T/P filters', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));
    await user.click(screen.getByRole('button', { name: /view full history/i }));

    const paperTrail = screen.getByRole('heading', { name: /attendance history/i }).closest('section')!;
    expect(within(paperTrail).getByLabelText('Start date')).toHaveAttribute('type', 'date');
    expect(within(paperTrail).getByLabelText('End date')).toHaveAttribute('type', 'date');
    expect(within(paperTrail).queryByRole('searchbox')).not.toBeInTheDocument();
    expect(paperTrail).toHaveTextContent('1 punch loaded · newest first');

    await user.click(within(paperTrail).getByRole('button', { name: 'L' }));
    expect(await within(paperTrail).findByText(/no punches match these filters/i)).toBeInTheDocument();
    await user.click(within(paperTrail).getByRole('button', { name: 'P' }));
    await waitFor(() => expect(paperTrail).toHaveTextContent('1 punch loaded · newest first'));
  });

  it('presents manual timetable fallback as a structured local-only form', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));
    await user.click(screen.getByRole('button', { name: /manual session/i }));

    const dialog = screen.getByRole('dialog', { name: /add a session/i });
    expect(dialog).toHaveTextContent(/use this only when a class is missing/i);
    expect(within(dialog).getAllByDisplayValue('')).toHaveLength(6);
    expect(within(dialog).getByText(/saved only in tendo/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /save session/i })).toBeEnabled();
  });

  it('adds a local-only course to the account course roster', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));
    expect(await screen.findByRole('heading', { name: /my courses/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /add course/i }));
    await user.type(screen.getByLabelText('Course code'), 'bacs4003');
    await user.type(screen.getByLabelText('Course name'), 'Final Year Project');
    await user.click(screen.getByLabelText('Tutorial'));
    await user.click(screen.getByRole('button', { name: /save course/i }));
    expect(await screen.findByRole('heading', { name: 'Final Year Project' })).toBeInTheDocument();
    expect(screen.getByText('BACS4003')).toBeInTheDocument();
  });

  it('validates all six attendance digits before enabling the punch', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));
    await user.click(screen.getByRole('button', { name: /take attendance/i }));

    const input = screen.getByLabelText(/six-digit code/i);
    const submit = screen.getByRole('button', { name: /punch attendance/i });
    expect(submit).toBeDisabled();
    await user.type(input, '123456');
    expect(submit).toBeEnabled();
  });

  it('opens the complete Planner and Marks workspaces in demo mode', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));
    await user.click(screen.getByRole('button', { name: 'Planner' }));
    expect(await screen.findByRole('heading', { name: 'Planner' })).toBeInTheDocument();
    expect(screen.getAllByText('Architecture report').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: 'Marks' }));
    expect(await screen.findByRole('heading', { name: 'Marks' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Official TARUMT results' })).toBeInTheDocument();
    expect(screen.getByText('3.5123')).toBeInTheDocument();
    expect(screen.getByText('Projected GPA')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Software Engineering' })).toBeInTheDocument();
  });

  it('updates Planner status directly from the four-step workflow control', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /preview with demo data/i }));
    await user.click(screen.getByRole('button', { name: 'Planner' }));

    const card = screen.getAllByRole('button', { name: /view details for architecture report/i }).map((btn) => btn.closest('article')).find(Boolean)!;
    const status = within(card).getByRole('group', { name: /update status for architecture report/i });
    expect(within(status).getAllByRole('button')).toHaveLength(4);
    expect(within(status).getByRole('button', { name: /set architecture report status to started/i })).toHaveAttribute('aria-pressed', 'true');
    expect(within(status).queryByRole('combobox')).not.toBeInTheDocument();

    await user.click(within(status).getByRole('button', { name: /set architecture report status to graded/i }));
    expect(screen.queryByText('Architecture report')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /graded planner items/i }));
    expect(screen.getByText('Architecture report')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: /update status for architecture report/i })).getByRole('button', { name: /set architecture report status to graded/i })).toHaveAttribute('aria-pressed', 'true');
  });
});
