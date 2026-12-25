import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type {
  AccountSummary,
  AppFailure,
  AttendanceReceipt,
  ClassSession,
  CloudStatus,
  CourseAttendance,
  DashboardData,
  LoginInput,
  MonitoringData,
  SemesterArchive,
  SemesterWorkspace,
  NotificationNavigation,
} from '../shared/contracts';
import { createDemoReceipt, demoDashboard } from './demo';
import { MonitoringSection, SessionDetailDialog } from './MonitoringSection';
import { PlannerScreen } from './PlannerScreen';
import { MarksScreen } from './MarksScreen';
import { DeviceIdentityDialog } from './DeviceIdentityDialog';
import { CourseCatalogSection } from './CourseCatalogSection';
import { AttendanceHistorySection } from './AttendanceHistorySection';
import { PageGuide } from './PageGuide';
import { CloudSettingsDialog, CloudSyncDialog } from './CloudSettingsDialog';
import { GeneralSettingsDialog } from './GeneralSettingsDialog';
import { TendoCalendarReconnect } from './TendoCalendarReconnect';
import { NotificationSettingsDialog } from './NotificationSettingsDialog';
import { SemesterArchiveView } from './SemesterArchiveView';
import { ManageSemestersDialog, SemesterSelector } from './SemesterControls';
import { semesterName } from '../shared/semesters';
import { DeviceIdentityNotice } from './DeviceIdentityNotice';
import { SelectField } from './SelectField';
import { useToast } from './ToastProvider';
import { TendoAiLauncher, TendoAiPanel } from './TendoAiPanel';
import { MALAYSIA_TIMEZONE, malaysiaDateKey, semesterWeekFor, semesterWindowFor } from './academic-calendar';

type Screen = 'courses' | 'planner' | 'marks';
type Theme = 'light' | 'dark';
type AttendanceEntryContext = Extract<NotificationNavigation, { action: 'attendance_entry' }>;

function Icon({ name }: { name: 'courses' | 'planner' | 'marks' | 'punch' | 'refresh' | 'moon' | 'sun' | 'close' | 'plus' | 'logout' | 'profile' | 'settings' | 'cloud' | 'cloudPaused' }) {
  const paths: Record<typeof name, React.ReactNode> = {
    courses: <><path d="M4 5.5 12 2l8 3.5-8 3.5-8-3.5Z"/><path d="M6 8.2V14c0 1.5 2.7 3 6 3s6-1.5 6-3V8.2"/><path d="M20 6v7"/></>,
    planner: <><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4m8-4v4M4 10h16M8 14h3m2 0h3m-8 3h3"/></>,
    marks: <><path d="M5 19V9m7 10V5m7 14v-7"/><path d="M3 21h18"/></>,
    punch: <><path d="M7 3h10v4a3 3 0 0 0 0 6v8H7v-8a3 3 0 0 0 0-6V3Z"/><circle cx="12" cy="9" r="1"/><circle cx="12" cy="15" r="1"/></>,
    refresh: <><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></>,
    moon: <path d="M20 15.4A8 8 0 0 1 8.6 4 8.1 8.1 0 1 0 20 15.4Z"/>,
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    plus: <path d="M12 5v14M5 12h14"/>,
    logout: <><path d="M10 5H5v14h5m4-3 4-4-4-4m4 4H9"/></>,
    profile: <><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-4 3.1-6 7-6s6.2 2 7 6"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/></>,
    cloud: <><path d="M7 18h10a4 4 0 0 0 .8-7.9A6 6 0 0 0 6.4 8.5 4.8 4.8 0 0 0 7 18Z"/><path d="m9 13 3-3 3 3m-3-3v6"/></>,
    cloudPaused: <><path d="M7 18h10a4 4 0 0 0 .8-7.9A6 6 0 0 0 6.4 8.5 4.8 4.8 0 0 0 7 18Z"/><path d="M10 11v5m4-5v5"/></>,
  };
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>;
}

function riskFor(rate: number): 'safe' | 'warning' | 'critical' {
  if (rate > 85) return 'safe';
  if (rate >= 80) return 'warning';
  return 'critical';
}

function formatTime(value: string | null): string {
  if (!value) return 'Not synced yet';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value;
  return new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
  }).format(parsed);
}

function classClock(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value || 'Time pending';
  return new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
}

function countdownClock(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':');
}

function firstName(account?: AccountSummary): string {
  const source = account?.fullName || account?.label || 'there';
  return source.trim().split(/\s+/)[0];
}

function accountLabel(account?: AccountSummary): string {
  return account?.label.trim() || 'there';
}

function timeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 22) return 'Good evening';
  return 'Burning the midnight oil';
}

function StatusPill({ dashboard }: { dashboard: DashboardData }) {
  const live = dashboard.connection === 'online' && !dashboard.stale;
  return (
    <div className={`status-pill ${live ? 'is-live' : 'is-cached'}`}>
      <span className="status-dot" />
      {live ? 'Live data' : 'Cached data'}
    </div>
  );
}

const previewBuild = typeof __TENDO_PREVIEW__ !== 'undefined' && __TENDO_PREVIEW__;

function LoginForm({ onLogin, onDemo, onCloud, initialAccount, busy, error }: {
  onLogin: (input: LoginInput) => Promise<void>;
  onDemo: () => void;
  onCloud?: () => void;
  initialAccount?: AccountSummary | null;
  busy: boolean;
  error: string | null;
}) {
  const [advanced, setAdvanced] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await onLogin({
      label: String(form.get('label') || ''),
      studentId: String(form.get('studentId') || ''),
      password: String(form.get('password') || ''),
      deviceId: String(form.get('deviceId') || ''),
      deviceModel: String(form.get('deviceModel') || ''),
    });
  }

  const locked = initialAccount?.sessionState === 'cloud_locked';
  return (
    <div className="welcome-auth-card">
      {onCloud && <><button className="cloud-continue-button" type="button" disabled={busy} onClick={onCloud}><Icon name="cloud" /><span><strong>Continue with Tendo Cloud</strong><small>Restore your Profiles and academic workspace</small></span></button><div className="auth-divider"><span>or</span></div></>}
    <form className="login-card" onSubmit={submit}>
      <div className="form-heading">
        <span className="eyebrow">{locked ? 'Unlock Cloud Profile' : 'TARUMT login'}</span>
        <h2>{locked ? initialAccount.label : 'Student ID and password'}</h2>
        <p>{locked ? 'Your Profile and records are already here. Enter the TARUMT password once on this device.' : 'Log in directly with an authorized TARUMT account.'}</p>
      </div>

      <label>
        <span>Student ID</span>
        <input name="studentId" inputMode="numeric" autoComplete="username" placeholder="Enter student ID" defaultValue={initialAccount?.studentId ?? ''} readOnly={locked} required />
      </label>
      <label>
        <span>Password</span>
        <input name="password" type="password" autoComplete="current-password" placeholder="Your TARUMT password" autoFocus={locked} required />
      </label>
      <button className="text-toggle" type="button" onClick={() => setAdvanced((value) => !value)} aria-expanded={advanced}>
        {advanced ? 'Hide' : 'Show'} local account options
        <span aria-hidden="true">{advanced ? '−' : '+'}</span>
      </button>

      {advanced && (
        <div className="advanced-fields">
          <label>
            <span>Local nickname <em>optional</em></span>
            <input name="label" placeholder="Alex · Main" defaultValue={initialAccount?.label ?? ''} />
          </label>
          <label>
            <span>Device ID <em>optional</em></span>
            <input name="deviceId" placeholder="Generated once if blank" defaultValue={initialAccount?.deviceId ?? ''} />
          </label>
          <label>
            <span>Device model <em>optional</em></span>
            <input name="deviceModel" placeholder="e.g. iPhone 15 Pro" defaultValue={initialAccount?.deviceModel ?? ''} />
          </label>
          <DeviceIdentityNotice />
        </div>
      )}

      {error && <div className="inline-error" role="alert">{error}</div>}

      <button className="primary-button full" disabled={busy} type="submit">
        {busy ? 'Logging in…' : locked ? 'Unlock Profile' : 'Log in'}
      </button>
      <button className="secondary-button full" disabled={busy} type="button" onClick={onDemo}>
        Preview with demo data
      </button>
    </form>
    </div>
  );
}

function SavedAccountLogin({ accounts, onSelect, onUseAnother, onDemo, onCloud, busy, error }: {
  accounts: AccountSummary[];
  onSelect: (account: AccountSummary) => Promise<void>;
  onUseAnother: () => void;
  onDemo: () => void;
  onCloud: () => void;
  busy: boolean;
  error: string | null;
}) {
  const [busyProfileId, setBusyProfileId] = useState<string | null>(null);

  async function choose(account: AccountSummary) {
    setBusyProfileId(account.id);
    try {
      await onSelect(account);
    } finally {
      setBusyProfileId(null);
    }
  }

  return (
    <section className="saved-login" aria-labelledby="saved-login-title">
      <div className="form-heading">
        <span className="eyebrow">Saved on this device</span>
        <h2 id="saved-login-title">Welcome back</h2>
        <p>Choose an account to log in. Its saved password is encrypted locally on this device.</p>
      </div>
      <button className="cloud-continue-button" type="button" disabled={busy} onClick={onCloud}><Icon name="cloud" /><span><strong>Continue with Tendo Cloud</strong><small>Restore or manage the bound workspace</small></span></button>
      <div className="auth-divider"><span>or choose a local Profile</span></div>
      <div className="saved-account-list">
        {accounts.map((account) => (
          <button
            className={`saved-account-card${busyProfileId === account.id ? ' is-loading' : ''}`}
            type="button"
            key={account.id}
            disabled={busy}
            onClick={() => void choose(account)}
            aria-label={account.sessionState === 'cloud_locked' ? `Unlock ${account.label}` : `Log in as ${account.label}`}
          >
            <span className="account-avatar">{firstName(account).slice(0, 1).toUpperCase()}</span>
            <span className="saved-account-copy">
              <strong>{account.label}</strong>
              <small>{account.studentId}{account.sessionState === 'cloud_locked' ? ' · Cloud Profile locked' : ''}</small>
            </span>
            <span className="saved-account-action">{busyProfileId === account.id ? 'Logging in…' : account.sessionState === 'cloud_locked' ? 'Enter password →' : 'Log in →'}</span>
          </button>
        ))}
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      <button className="secondary-button full" disabled={busy} type="button" onClick={onUseAnother}>
        Log in with another account
      </button>
      <button className="quiet-login-action" disabled={busy} type="button" onClick={onDemo}>
        Preview with demo data
      </button>
    </section>
  );
}

function Welcome({ accounts, onLogin, onSelectAccount, onDemo, onCloud, busy, error, theme, onTheme }: {
  accounts: AccountSummary[];
  onLogin: (input: LoginInput) => Promise<void>;
  onSelectAccount: (accountId: string) => Promise<void>;
  onDemo: () => void;
  onCloud: () => void;
  busy: boolean;
  error: string | null;
  theme: Theme;
  onTheme: () => void;
}) {
  const [showAccountForm, setShowAccountForm] = useState(accounts.length === 0);
  const [unlockingAccount, setUnlockingAccount] = useState<AccountSummary | null>(null);

  useEffect(() => {
    if (accounts.length === 0) return;
    setUnlockingAccount(null);
    setShowAccountForm(false);
  }, [accounts.length]);

  async function chooseAccount(account: AccountSummary) {
    if (account.sessionState === 'cloud_locked') {
      setUnlockingAccount(account);
      setShowAccountForm(true);
      return;
    }
    await onSelectAccount(account.id);
  }

  return (
    <main className="welcome-shell">
      <div className="welcome-utility-actions">
        <button className="theme-button" onClick={onTheme} aria-label={`Use ${theme === 'light' ? 'dark' : 'light'} mode`}><Icon name={theme === 'light' ? 'moon' : 'sun'} /></button>
        <PageGuide page="settings" plain />
      </div>
      <section className="welcome-story">
        <div className="brand-lockup large">
          <span className="brand-mark"><span /><span /><span /></span>
          <span>Tendo</span>
        </div>
        <div className="welcome-copy">
          <span className="eyebrow">Attendance, without the fog</span>
          <h1>Know every class you punched—and how much room is left.</h1>
          <p>Take attendance, watch the 80% line, and keep the semester legible from one local desktop.</p>
        </div>
        <div className="sample-ticket" aria-hidden="true">
          <div className="sample-ticket-top">
            <span>Today · 10:00</span>
            <span>6 digits</span>
          </div>
          <strong>BACS2063</strong>
          <span>Software Engineering</span>
          <div className="sample-punches"><i /><i /><i /><i /><i /><i /></div>
          <small>Ready to punch</small>
        </div>
      </section>
      <section className="welcome-form">
        {previewBuild ? (
          <div className="welcome-auth-card">
            <div className="form-heading">
              <span className="eyebrow">Demo workspace</span>
              <h2>Explore Tendo</h2>
              <p>Try Courses, Planner and Marks with sample records. This preview keeps your saved Profiles separate and has no live TARUMT login.</p>
            </div>
            <button className="primary-button full" type="button" onClick={onDemo}>Preview with demo data</button>
          </div>
        ) : accounts.length > 0 && !showAccountForm ? (
          <SavedAccountLogin
            accounts={accounts}
            onSelect={chooseAccount}
            onUseAnother={() => setShowAccountForm(true)}
            onDemo={onDemo}
            onCloud={onCloud}
            busy={busy}
            error={error}
          />
        ) : (
          <div className="login-form-stack">
            {accounts.length > 0 && (
              <button className="back-to-accounts" type="button" onClick={() => { setUnlockingAccount(null); setShowAccountForm(false); }}>
                ← Back to saved accounts
              </button>
            )}
            <LoginForm onLogin={onLogin} onDemo={onDemo} onCloud={onCloud} initialAccount={unlockingAccount} busy={busy} error={error} />
          </div>
        )}
      </section>
    </main>
  );
}

function CourseCard({ course, demo }: { course: CourseAttendance; demo: boolean }) {
  const risk = riskFor(course.rate);
  const filled = Math.round((course.rate / 100) * 12);
  return (
    <article className={`course-card risk-${risk}`}>
      <header>
        <div>
          <span className="course-code">{course.courseCode}</span>
          <h3>{course.courseName}</h3>
        </div>
        <div className="rate-stamp" aria-label={`${course.rate}% attendance`}>
          <strong>{course.rate}</strong><span>%</span>
        </div>
      </header>
      {demo ? (
        <div className="session-punches" aria-label="Demo semester session preview">
          {Array.from({ length: 12 }, (_, index) => (
            <span key={index} className={index < filled ? 'attended' : index === filled && risk === 'critical' ? 'missed' : 'upcoming'} />
          ))}
        </div>
      ) : (
        <div className="session-sync-note">Session dots appear after timetable history is synced.</div>
      )}
      <footer>
        <span className={`risk-label ${risk}`}>{risk === 'safe' ? 'Comfortable' : risk === 'warning' ? 'Watch the line' : 'Below threshold'}</span>
        <button className="quiet-link" type="button">View course <span>→</span></button>
      </footer>
    </article>
  );
}

function CoursesScreen({ dashboard, onPunch, navigation, onNavigationHandled, cloudRevision }: {
  dashboard: DashboardData;
  onPunch: (context?: AttendanceEntryContext | null) => void;
  navigation: Extract<NotificationNavigation, { screen: 'courses'; action: 'session_details' | 'course_details' }> | null;
  onNavigationHandled: () => void;
  cloudRevision: number;
}) {
  const [monitoring, setMonitoring] = useState<MonitoringData | null>(null);
  const [attendanceAlertsOpen, setAttendanceAlertsOpen] = useState(false);
  const [selectedDeskSession, setSelectedDeskSession] = useState<ClassSession | null>(null);
  const [scheduleNow, setScheduleNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setScheduleNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const currentSession = monitoring?.sessions
    .filter((item) => new Date(item.startsAt).valueOf() <= scheduleNow && new Date(item.endsAt).valueOf() > scheduleNow)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const upcomingSession = monitoring?.sessions
    .filter((item) => (item.status === 'scheduled' || item.status === 'replacement') && new Date(item.startsAt).valueOf() > scheduleNow)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const deskSession = currentSession ?? upcomingSession;
  const semester = useMemo(() => semesterWindowFor(monitoring?.sessions ?? [], Boolean(dashboard.isDemo)), [dashboard.isDemo, monitoring?.sessions]);
  const nextClass = deskSession ?? dashboard.today.find((item) => !item.takenAt) ?? dashboard.today[0];
  const deskDate = deskSession ? new Date(deskSession.startsAt) : new Date();
  const deskSessionStart = deskSession ? new Date(deskSession.startsAt).valueOf() : null;
  const deskSessionEnd = deskSession ? new Date(deskSession.endsAt).valueOf() : null;
  const scheduleTitle = deskSession && deskSessionStart !== null && deskSessionEnd !== null
    ? deskSessionStart > scheduleNow
      ? `Next class in ${countdownClock(deskSessionStart - scheduleNow)}`
      : `Class in progress · ${countdownClock(deskSessionEnd - scheduleNow)} left`
    : nextClass ? 'Latest class' : 'Clear for now';
  const punchCountIsCurrent = dashboard.updatedAt
    && Number.isFinite(Date.parse(dashboard.updatedAt))
    && malaysiaDateKey(dashboard.updatedAt) === malaysiaDateKey(new Date(scheduleNow));
  const todayPunchSentence = !dashboard.stale && punchCountIsCurrent
    && typeof dashboard.todayPunchCount === 'number'
    && Number.isInteger(dashboard.todayPunchCount)
    && dashboard.todayPunchCount >= 0
    ? dashboard.todayPunchCount === 0
      ? ' No attendance punches were recorded today.'
      : ` ${dashboard.todayPunchCount} attendance ${dashboard.todayPunchCount === 1 ? 'punch was' : 'punches were'} recorded today.`
    : '';

  useEffect(() => {
    if (!selectedDeskSession || !monitoring) return;
    const refreshed = monitoring.sessions.find((session) => session.id === selectedDeskSession.id);
    if (refreshed && refreshed !== selectedDeskSession) setSelectedDeskSession(refreshed);
  }, [monitoring, selectedDeskSession]);

  function openDeskSession() {
    if (!deskSession || deskSessionStart === null || deskSessionEnd === null) return;
    const ongoing = deskSessionStart <= scheduleNow && deskSessionEnd > scheduleNow;
    const recorded = Boolean(deskSession.takenAt) || deskSession.status === 'attended';
    const eligibleToPunch = deskSession.status === 'scheduled' || deskSession.status === 'replacement';
    if (ongoing && !recorded && eligibleToPunch) {
      onPunch({
        screen: 'courses', action: 'attendance_entry', accountId: dashboard.account.id,
        sessionId: deskSession.id, courseCode: deskSession.courseCode, courseName: deskSession.courseName,
        classType: deskSession.classType, startsAt: deskSession.startsAt, endsAt: deskSession.endsAt,
      });
      return;
    }
    setSelectedDeskSession(deskSession);
  }

  const deskActionLabel = deskSession
    ? deskSessionStart !== null && deskSessionEnd !== null && deskSessionStart <= scheduleNow && deskSessionEnd > scheduleNow && !deskSession.takenAt && deskSession.status !== 'attended' && (deskSession.status === 'scheduled' || deskSession.status === 'replacement')
      ? `Take attendance for ${deskSession.courseCode} ${deskSession.courseName}`
      : `View attendance details for ${deskSession.courseCode} ${deskSession.courseName}`
    : undefined;
  return (
    <>
      <section className="dashboard-intro">
        <div>
          <span className="eyebrow">Semester pulse</span>
          <h1>{timeGreeting()}, {accountLabel(dashboard.account)}.</h1>
          <p>{dashboard.stale ? 'Showing the last good snapshot while TARUMT is unreachable.' : `Your attendance board is up to date.${todayPunchSentence}`}</p>
        </div>
        <div className="intro-status">
          <PageGuide page="courses" />
          <div className="intro-status-readout" role="group" aria-label="Connection status">
            <StatusPill dashboard={dashboard} />
            <span className={`wifi-label wifi-${dashboard.wifi}`}><i />{dashboard.wifi === 'connected' ? 'Campus Wi-Fi' : dashboard.wifi === 'disconnected' ? 'Network not confirmed' : 'Network unchecked'}</span>
          </div>
        </div>
      </section>

      <section className="action-grid">
        <button className="punch-ticket" onClick={() => onPunch(null)}>
          <span className="ticket-notch top" /><span className="ticket-notch bottom" />
          <span className="ticket-kicker">Attendance ticket</span>
          <span className="ticket-title">Punch in</span>
          <span className="ticket-subtitle">Enter today’s six-digit code</span>
          <span className="ticket-action"><Icon name="punch" /> Take attendance</span>
        </button>

        <article
          className={`next-class-card${deskSession ? ' is-interactive' : ''}`}
          role={deskSession ? 'button' : undefined}
          tabIndex={deskSession ? 0 : undefined}
          aria-label={deskActionLabel}
          onClick={deskSession ? openDeskSession : undefined}
          onKeyDown={deskSession ? (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            openDeskSession();
          } : undefined}
        >
          <div className="card-title-row">
            <div><span className="eyebrow">Schedule desk</span><h2 aria-live="off">{scheduleTitle}</h2></div>
            <span className="day-chip">{new Intl.DateTimeFormat('en-MY', {
              timeZone: MALAYSIA_TIMEZONE,
              weekday: 'short',
              day: 'numeric',
            }).format(deskDate)}</span>
          </div>
          {nextClass ? (
            <div className="next-class-body">
              <div className="time-block"><strong>{classClock(nextClass.startsAt)}</strong><span>to {classClock(nextClass.endsAt)}</span></div>
              <div><strong>{nextClass.courseCode}</strong><span>{nextClass.courseName}</span><small>{nextClass.venue} · {nextClass.classType}</small></div>
              <span className={`taken-badge ${nextClass.takenAt ? 'done' : ''}`}>{nextClass.takenAt ? 'Punched' : 'Waiting'}</span>
            </div>
          ) : <p className="empty-copy">No classes were returned for today.</p>}
        </article>
      </section>

      {selectedDeskSession && <SessionDetailDialog session={selectedDeskSession} week={semesterWeekFor(malaysiaDateKey(selectedDeskSession.startsAt), semester)} onClose={() => setSelectedDeskSession(null)} />}

      {dashboard.message && <div className="cache-banner">{dashboard.message}</div>}

      <MonitoringSection key={`monitoring-${cloudRevision}`} dashboard={dashboard} onData={setMonitoring} navigation={navigation} onNavigationHandled={onNavigationHandled} onSettings={() => setAttendanceAlertsOpen(true)} />

      <AttendanceHistorySection key={dashboard.account.id} accountId={dashboard.account.id} receipts={dashboard.recentReceipts} demo={Boolean(dashboard.isDemo)} />

      <CourseCatalogSection key={`courses-${cloudRevision}`} dashboard={dashboard} />
      {attendanceAlertsOpen && <NotificationSettingsDialog accountId={dashboard.account.id} demo={dashboard.isDemo} section="attendance" onClose={() => setAttendanceAlertsOpen(false)} />}
    </>
  );
}

function AttendanceDialog({ dashboard, onClose, onSuccess, context }: {
  dashboard: DashboardData;
  onClose: () => void;
  onSuccess: (receipt: AttendanceReceipt) => Promise<void>;
  context?: Extract<NotificationNavigation, { action: 'attendance_entry' }> | null;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<AttendanceReceipt | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError('Enter all six digits before punching in.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = dashboard.isDemo
      ? ({ ok: true, data: createDemoReceipt(code) } as const)
      : await window.tendo.submitAttendance(dashboard.account.id, code);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setReceipt(result.data);
    await onSuccess(result.data);
  }

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <section className={`attendance-dialog ${receipt ? 'is-receipt' : ''}`} role="dialog" aria-modal="true" aria-labelledby="attendance-title">
        <button className="dialog-close" onClick={onClose} disabled={busy} aria-label="Close"><Icon name="close" /></button>
        {!receipt ? (
          <form onSubmit={submit}>
            <span className="dialog-ticket-hole left" /><span className="dialog-ticket-hole right" />
            <span className="eyebrow">Ready to punch</span>
            <h2 id="attendance-title">Take attendance</h2>
            <p>Submitting as <strong>{dashboard.account.label}</strong>. The response will identify the class.</p>
            {context && <div className="notification-class-context"><span>{context.classType}</span><strong>{context.courseCode} · {context.courseName}</strong><small>{classClock(context.startsAt)} to {classClock(context.endsAt)}</small></div>}
            <label className="code-label" htmlFor="attendance-code">Six-digit code</label>
            <input
              ref={inputRef}
              id="attendance-code"
              className="code-input"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="••••••"
              aria-describedby={error ? 'attendance-error' : undefined}
            />
            <div className="digit-track" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <span key={index} className={index < code.length ? 'filled' : ''} />)}</div>
            <div className="submit-context"><span className={`wifi-label wifi-${dashboard.wifi}`}><i />{dashboard.wifi === 'connected' ? 'Campus network detected' : dashboard.wifi === 'unknown' ? 'Network unchecked' : 'Network not confirmed'}</span><span>{code.length}/6</span></div>
            {error && <div id="attendance-error" className="inline-error" role="alert">{error}</div>}
            <button className="primary-button full punch-submit" disabled={busy || code.length !== 6} type="submit"><Icon name="punch" />{busy ? 'Punching…' : 'Punch attendance'}</button>
          </form>
        ) : (
          <div className="success-receipt">
            <div className="success-seal"><span>✓</span></div>
            <span className="eyebrow">Punch accepted</span>
            <h2 id="attendance-title">You’re recorded.</h2>
            <div className="receipt-course copyable-text"><span>{receipt.courseCode}</span><strong>{receipt.courseName}</strong></div>
            <dl>
              <div><dt>Class</dt><dd>{receipt.classDetails}</dd></div>
              <div><dt>Lecturer</dt><dd>{receipt.lecturer}</dd></div>
              <div><dt>Venue</dt><dd>{receipt.venue || 'Not returned'}</dd></div>
              <div><dt>Time</dt><dd>{receipt.classTime || formatTime(receipt.takenAt)}</dd></div>
            </dl>
            {receipt.percentageAfter !== null && <div className="receipt-rate"><span>Attendance after punch</span><strong>{receipt.percentageAfter}%</strong></div>}
            <button className="primary-button full" onClick={onClose}>Done</button>
          </div>
        )}
      </section>
    </div>
  );
}

function DashboardShell({ dashboard, onDetectionDisabled, accounts, onAddAccount, onSelectAccount, onLogout, onRefresh, refreshing, theme, onTheme, error, onAccountsChanged, onAccountRemoved, onDeviceIdentityCompleted, notificationNavigation, onNotificationHandled, cloudRevision, profileRevision }: {
  dashboard: DashboardData;
  accounts: AccountSummary[];
  onAddAccount: () => void;
  onSelectAccount: (id: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onRefresh: () => Promise<void>;
  refreshing: boolean;
  theme: Theme;
  onTheme: () => void;
  error: string | null;
  onAccountsChanged: (accounts: AccountSummary[]) => void;
  onAccountRemoved: (accounts: AccountSummary[]) => void;
  onDetectionDisabled: (accountId: string) => void;
  onDeviceIdentityCompleted: (dashboard: DashboardData) => void;
  notificationNavigation: NotificationNavigation | null;
  onNotificationHandled: () => void;
  cloudRevision: number;
  profileRevision: number;
}) {
  const [screen, setScreen] = useState<Screen>('courses');
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paOpen, setPaOpen] = useState(false);
  const [paWorkspaceRevision, setPaWorkspaceRevision] = useState(0);
  const [paInitialView, setPaInitialView] = useState<'chat' | 'list' | 'inbox'>('chat');
  const [cloudOpen, setCloudOpen] = useState(false);
  const [syncIssueCount, setSyncIssueCount] = useState(0);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus | null>(null);
  const [cloudToggleBusy, setCloudToggleBusy] = useState(false);
  const showToast = useToast();
  const [deviceIdentityDismissed, setDeviceIdentityDismissed] = useState(false);
  const [attendanceContext, setAttendanceContext] = useState<Extract<NotificationNavigation, { action: 'attendance_entry' }> | null>(null);
  const [courseNavigation, setCourseNavigation] = useState<Extract<NotificationNavigation, { screen: 'courses'; action: 'session_details' | 'course_details' }> | null>(null);
  const [plannerItemId, setPlannerItemId] = useState<string | null>(null);
  const [examRecordId, setExamRecordId] = useState<string | null>(null);
  const [marksPlanId, setMarksPlanId] = useState<string | null>(null);
  const [semesters, setSemesters] = useState<SemesterWorkspace[]>([]);
  const [selectedArchiveId, setSelectedArchiveId] = useState<string | null>(null);
  const [archive, setArchive] = useState<SemesterArchive | null>(null);
  const [semesterManageOpen, setSemesterManageOpen] = useState(false);
  const [openHeaderMenu, setOpenHeaderMenu] = useState<'semester' | 'profile' | null>(null);
  const [current, setCurrent] = useState(dashboard);
  useEffect(() => setCurrent(dashboard), [dashboard]);

  useEffect(() => {
    if (current.isDemo) return;
    let active = true;
    void window.tendo.listSemesters(current.account.id).then((result) => {
      if (!active || !result.ok) return;
      const previousCurrent = semesters.find((semester) => semester.status === 'current')?.id;
      const nextCurrent = result.data.find((semester) => semester.status === 'current')?.id;
      setSemesters(result.data);
      if (cloudRevision > 0 && previousCurrent && nextCurrent !== previousCurrent) void onRefresh();
    });
    return () => { active = false; };
  }, [cloudRevision, current.account.id, current.isDemo]);

  useEffect(() => {
    if (!selectedArchiveId || current.isDemo) { setArchive(null); return; }
    let active = true;
    void window.tendo.getSemesterArchive(current.account.id, selectedArchiveId).then((result) => {
      if (active) setArchive(result.ok ? result.data : null);
    });
    return () => { active = false; };
  }, [selectedArchiveId, current.account.id, current.isDemo, cloudRevision]);

  useEffect(() => { setSelectedArchiveId(null); setArchive(null); setSemesters([]); }, [current.account.id]);

  useEffect(() => {
    if (current.isDemo) {
      setSyncIssueCount(0);
      return;
    }
    let cancelled = false;
    void Promise.all([window.tendo.listCloudConflicts(current.account.id), window.tendo.getCloudStatus()]).then(([conflicts, status]) => {
      if (cancelled) return;
      setSyncIssueCount(conflicts.ok ? conflicts.data.length : 0);
      setCloudStatus(status.ok ? status.data : null);
    });
    return () => { cancelled = true; };
  }, [cloudRevision, current.account.id, current.isDemo, cloudOpen, settingsOpen]);

  useEffect(() => {
    if (!notificationNavigation) return;
    if (notificationNavigation.screen === 'pa') {
      setPaInitialView('inbox');
      setPaOpen(true);
      onNotificationHandled();
      return;
    }
    if (notificationNavigation.screen === 'planner') {
      setScreen('planner');
      if (notificationNavigation.action === 'planner_details') setPlannerItemId(notificationNavigation.itemId);
      else {
        setExamRecordId(notificationNavigation.examId ?? '__overview__');
        if (notificationNavigation.examId) {
          void window.tendo.listSemesters(current.account.id).then(async (result) => {
            if (!result.ok) return;
            for (const semester of result.data.filter((candidate) => candidate.status === 'closed')) {
              const archived = await window.tendo.getSemesterArchive(current.account.id, semester.id);
              if (archived.ok && archived.data.exams.records.some((record) => record.id === notificationNavigation.examId)) {
                setSelectedArchiveId(semester.id);
                return;
              }
            }
          });
        }
      }
      return;
    }
    setScreen('courses');
    if (notificationNavigation.action === 'attendance_entry') {
      setAttendanceContext(notificationNavigation);
      setAttendanceOpen(true);
      onNotificationHandled();
    } else {
      setCourseNavigation(notificationNavigation);
    }
  }, [notificationNavigation, onNotificationHandled, current.account.id]);

  async function attendanceSuccess(receipt: AttendanceReceipt) {
    setCurrent((value) => ({ ...value, recentReceipts: [receipt, ...value.recentReceipts] }));
    if (!current.isDemo) await onRefresh();
  }

  async function handleCloudControl() {
    if (syncIssueCount > 0) {
      setCloudOpen(true);
      return;
    }
    if (!cloudStatus?.binding) return;
    setCloudToggleBusy(true);
    const pausing = !cloudStatus.syncPaused;
    const result = pausing ? await window.tendo.pauseCloudSync() : await window.tendo.resumeCloudSync();
    setCloudToggleBusy(false);
    if (!result.ok) {
      showToast({ message: result.message, kind: 'error' });
      return;
    }
    setCloudStatus(result.data);
    const conflicts = await window.tendo.listCloudConflicts(current.account.id);
    if (conflicts.ok) {
      setSyncIssueCount(conflicts.data.length);
      if (!pausing && conflicts.data.length > 0) setCloudOpen(true);
    }
    showToast({ message: pausing ? 'Synchronization paused.' : 'Synchronization resumed and Cloud checked.', kind: 'success' });
  }

  return (
    <div className={`app-shell${paOpen && !current.isDemo ? ' pa-open' : ''}`}>
      <header className="app-header">
        <div className="brand-lockup"><span className="brand-mark"><span /><span /><span /></span><span>Tendo</span></div>
        <nav aria-label="Main navigation">
          {(['courses', 'planner', 'marks'] as Screen[]).map((item) => (
            <button key={item} className={screen === item ? 'active' : ''} aria-current={screen === item ? 'page' : undefined} onClick={() => setScreen(item)}><Icon name={item} />{item[0].toUpperCase() + item.slice(1)}</button>
          ))}
        </nav>
        <div className="header-actions">
          <button className="icon-button" onClick={onRefresh} disabled={refreshing || current.isDemo} aria-label="Refresh current Profile" title="Refresh current Profile"><Icon name="refresh" /></button>
          <button className="icon-button" onClick={onTheme} aria-label={`Use ${theme === 'light' ? 'dark' : 'light'} mode`}><Icon name={theme === 'light' ? 'moon' : 'sun'} /></button>
          {!current.isDemo && <button className={`icon-button cloud-header-button${syncIssueCount ? ' has-sync-issues' : ''}${cloudStatus?.syncPaused ? ' is-paused' : ''}`} onClick={() => void handleCloudControl()} disabled={cloudToggleBusy || !cloudStatus?.binding} aria-label={syncIssueCount ? `Review ${syncIssueCount} Cloud sync ${syncIssueCount === 1 ? 'decision' : 'decisions'}` : !cloudStatus?.binding ? 'Cloud is not configured; open General settings to connect' : cloudStatus.syncPaused ? 'Resume Cloud sync' : 'Pause Cloud sync'}><Icon name={cloudStatus?.syncPaused ? 'cloudPaused' : 'cloud'} />{syncIssueCount > 0 && <span className="cloud-issue-count" aria-hidden="true">{syncIssueCount > 9 ? '9+' : syncIssueCount}</span>}</button>}
          {!current.isDemo && <button className="icon-button" onClick={() => setSettingsOpen(true)} aria-label="Open General settings"><Icon name="settings" /></button>}
          {!current.isDemo && <SemesterSelector semesters={semesters} selectedId={selectedArchiveId} open={openHeaderMenu === 'semester'} onOpenChange={(open) => setOpenHeaderMenu(open ? 'semester' : null)} onSelect={setSelectedArchiveId} onManage={() => setSemesterManageOpen(true)} />}
          <div className="account-control">
            <span className="account-avatar">{accountLabel(current.account).slice(0, 1).toUpperCase()}</span>
            {previewBuild && current.isDemo ? <strong>Demo</strong> : <SelectField
              compact
              ariaLabel="Current account"
              expanded={openHeaderMenu === 'profile'}
              onExpandedChange={(open) => setOpenHeaderMenu(open ? 'profile' : null)}
              value={current.isDemo ? 'demo' : current.account.id}
              onChange={(value) => value === 'add' ? onAddAccount() : value === 'demo' ? undefined : void onSelectAccount(value)}
              options={[...(current.isDemo ? [{ value: 'demo', label: 'Demo workspace' }] : []), ...accounts.map((account) => ({ value: account.id, label: account.label })), { value: 'add', label: '＋ Add account' }]}
            />}
          </div>
          {!current.isDemo && <button className="icon-button logout-button" onClick={onLogout} aria-label="Log out current account"><Icon name="logout" /></button>}
        </div>
      </header>
      <main className="app-content">
        {!current.isDemo && <TendoCalendarReconnect accountId={current.account.id} profileName={current.account.label} />}
        {error && <div className="cache-banner" role="alert">{error}</div>}
        {selectedArchiveId && <div className="semester-archive-banner"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg><span><strong>Viewing {archive?.semester.label ?? 'past semester'}</strong>Read only. Its records stay separate from the current semester.</span><button type="button" onClick={() => setSelectedArchiveId(null)}>Return to current semester</button></div>}
        {selectedArchiveId ? archive ? <SemesterArchiveView archive={archive} screen={screen} openExamId={examRecordId} onExamOpened={() => { setExamRecordId(null); onNotificationHandled(); }} /> : <div className="large-empty"><strong>Opening the semester archive…</strong></div>
          : screen === 'courses' ? <CoursesScreen dashboard={current} cloudRevision={cloudRevision} onPunch={(context) => { setAttendanceContext(context ?? null); setAttendanceOpen(true); }} navigation={courseNavigation} onNavigationHandled={() => { setCourseNavigation(null); onNotificationHandled(); }} /> : screen === 'planner' ? <PlannerScreen accountId={current.account.id} demo={Boolean(current.isDemo)} attendanceRevision={`${current.updatedAt ?? 'never'}:${current.recentReceipts[0]?.id ?? 'none'}:${cloudRevision}`} profileRevision={profileRevision + paWorkspaceRevision} openItemId={plannerItemId} openExamId={examRecordId} onNotificationItemOpened={() => { setPlannerItemId(null); setExamRecordId(null); onNotificationHandled(); }} /> : <MarksScreen accountId={current.account.id} demo={Boolean(current.isDemo)} dataRevision={cloudRevision + profileRevision + paWorkspaceRevision} openCourseId={marksPlanId} onSourceOpened={() => setMarksPlanId(null)} />}
      </main>
      {!current.isDemo && <><TendoAiPanel key={current.account.id} accountId={current.account.id} page={screen} archiveLabel={selectedArchiveId ? archive?.semester.label ?? 'Past semester' : null} initialView={paInitialView} revision={cloudRevision} open={paOpen} onWorkspaceChanged={() => setPaWorkspaceRevision((value) => value + 1)} onSemesterApplied={() => { void window.tendo.listSemesters(current.account.id).then((result) => { if (result.ok) setSemesters(result.data); }); setSelectedArchiveId(null); setPaWorkspaceRevision((value) => value + 1); void onRefresh(); }} onClose={() => setPaOpen(false)} onOpenSettings={() => { setPaOpen(false); setSettingsOpen(true); }} onOpenMarks={() => { setPaOpen(false); setSelectedArchiveId(null); setScreen('marks'); }} onOpenSource={(source) => {
          setPaOpen(false);
          if (source.kind === 'planner') { setSelectedArchiveId(null); setScreen('planner'); setPlannerItemId(source.id); }
          else if (source.kind === 'marks') { setSelectedArchiveId(null); setMarksPlanId(source.id); setScreen('marks'); }
          else if (source.kind === 'exam') { setSelectedArchiveId(null); setScreen('planner'); setExamRecordId(source.id); }
          else if (source.kind === 'class') { setScreen('courses'); setCourseNavigation({ screen: 'courses', action: 'session_details', accountId: current.account.id, sessionId: source.id }); }
          else if (source.kind === 'archive') { setSelectedArchiveId(source.id); setScreen('planner'); }
        }} />
        {!paOpen && <TendoAiLauncher onClick={() => { setPaInitialView('chat'); setPaOpen(true); }} />}</>}
      {semesterManageOpen && <ManageSemestersDialog semesters={semesters} onClose={() => setSemesterManageOpen(false)} onView={setSelectedArchiveId}
        onSetIdentifier={async (semesterId, identifier, confirmation) => {
          const result = await window.tendo.setSemesterIdentifier(current.account.id, semesterId, identifier, confirmation);
          if (!result.ok) return result.message;
          setSemesters(result.data); setSelectedArchiveId(null); void onRefresh(); return null;
        }} onCloseSemester={async (nextLabel) => {
        const result = await window.tendo.closeSemester(current.account.id, nextLabel);
        if (!result.ok) return result.message;
        setSemesters(result.data);
        setSelectedArchiveId(null);
        setSemesterManageOpen(false);
        showToast({ message: `${result.data.find((semester) => semester.status === 'closed')?.label ?? 'Semester'} moved to the read-only archive.`, kind: 'success' });
        void onRefresh();
        return null;
      }} />}
      {attendanceOpen && <AttendanceDialog dashboard={current} context={attendanceContext} onClose={() => { setAttendanceOpen(false); setAttendanceContext(null); }} onSuccess={attendanceSuccess} />}
      {settingsOpen && !current.isDemo && <GeneralSettingsDialog account={current.account} onDetectionDisabled={() => onDetectionDisabled(current.account.id)} onClose={() => setSettingsOpen(false)} onSaved={onAccountsChanged} onRemoved={onAccountRemoved} />}
      {cloudOpen && !current.isDemo && <CloudSyncDialog account={current.account} onClose={() => setCloudOpen(false)} onChanged={() => {
        void Promise.all([window.tendo.getCloudStatus(), window.tendo.listCloudConflicts(current.account.id)]).then(([status, conflicts]) => {
          if (status.ok) setCloudStatus(status.data);
          if (conflicts.ok) setSyncIssueCount(conflicts.data.length);
        });
      }} />}
      {!current.isDemo && current.account.deviceIdentitySetupPending && !deviceIdentityDismissed && (
        <DeviceIdentityDialog
          account={current.account}
          onClose={() => setDeviceIdentityDismissed(true)}
          onCompleted={(nextDashboard) => {
            setCurrent(nextDashboard);
            onDeviceIdentityCompleted(nextDashboard);
          }}
        />
      )}
    </div>
  );
}

export function App() {
  const showToast = useToast();
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('tendo-theme') as Theme) || 'light');
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [welcomeCloudOpen, setWelcomeCloudOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notificationNavigation, setNotificationNavigation] = useState<NotificationNavigation | null>(null);
  const [cloudRevisions, setCloudRevisions] = useState<Record<string, number>>({});
  const [profileRevisions, setProfileRevisions] = useState<Record<string, number>>({});

  useEffect(() => {
    const keepSelectAllInsideEditors = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'a') return;
      const target = event.target instanceof Element ? event.target : null;
      const isEditor = target?.closest('input, textarea, [contenteditable="true"]');
      if (!isEditor) event.preventDefault();
    };

    document.addEventListener('keydown', keepSelectAllInsideEditors);
    return () => document.removeEventListener('keydown', keepSelectAllInsideEditors);
  }, []);

  useEffect(() => window.tendo.onCloudDataChanged((accountId) => {
    setCloudRevisions((current) => ({ ...current, [accountId]: (current[accountId] ?? 0) + 1 }));
  }), []);

  useEffect(() => window.tendo.onCloudReset(() => {
    localStorage.clear();
    window.location.reload();
  }), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('tendo-theme', theme);
  }, [theme]);

  useEffect(() => {
    const unsubscribe = window.tendo.onNotificationNavigation(setNotificationNavigation);
    void window.tendo.consumeNotificationNavigation().then((target) => {
      if (target) setNotificationNavigation(target);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    void (async () => {
      const result = await window.tendo.bootstrap();
      if (!result.ok) {
        setError(result.message);
        setBooting(false);
        return;
      }
      setAccounts(result.data.accounts);
      setDashboard(result.data.dashboard);
      setBooting(false);
      if (result.data.selectedAccountId) {
        const cloudResult = await window.tendo.syncCloudNow(result.data.selectedAccountId);
        if (cloudResult?.ok) setCloudRevisions((current) => ({ ...current, [result.data.selectedAccountId!]: (current[result.data.selectedAccountId!] ?? 0) + 1 }));
        setRefreshing(true);
        const refresh = await window.tendo.refreshDashboard(result.data.selectedAccountId);
        setRefreshing(false);
        if (refresh.ok) setDashboard(refresh.data);
        else {
          setDashboard(null);
          setError(refresh.message);
        }
      }
    })();
  }, []);

  const activeError = useMemo(() => error, [error]);

  async function login(input: LoginInput) {
    setBusy(true);
    setError(null);
    const result = await window.tendo.login(input);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDashboard(result.data);
    const boot = await window.tendo.bootstrap();
    if (boot.ok) setAccounts(boot.data.accounts);
    setLoginOpen(false);
  }

  async function selectAccount(id: string) {
    setRefreshing(true);
    setError(null);
    const result = await window.tendo.selectAccount(id);
    setRefreshing(false);
    if (result.ok) setDashboard(result.data);
    else {
      setError(result.message);
      if (result.code === 'AUTHENTICATION') setDashboard(null);
    }
  }

  async function refresh() {
    if (!dashboard || dashboard.isDemo) return;
    setRefreshing(true);
    const result = await window.tendo.refreshProfile(dashboard.account.id);
    setRefreshing(false);
    if (result.ok) {
      setDashboard(result.data.dashboard);
      setProfileRevisions((current) => ({ ...current, [dashboard.account.id]: (current[dashboard.account.id] ?? 0) + 1 }));
      setError(result.data.issues.length > 0 ? result.data.issues.join(' ') : null);
      showToast({
        message: result.data.issues.length > 0 ? `Profile refreshed with ${result.data.issues.length} ${result.data.issues.length === 1 ? 'issue' : 'issues'}.` : 'Current Profile refreshed.',
        kind: result.data.issues.length > 0 ? 'warning' : 'success',
      });
    } else {
      setError(result.message);
      if (result.code === 'AUTHENTICATION') setDashboard(null);
    }
  }

  async function logout() {
    if (!dashboard || dashboard.isDemo) return;
    setBusy(true);
    const result = await window.tendo.logout(dashboard.account.id);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setAccounts(result.data);
    setDashboard(null);
  }

  function accountsChanged(nextAccounts: AccountSummary[]) {
    setAccounts(nextAccounts);
    setDashboard((current) => {
      if (!current) return current;
      const updated = nextAccounts.find((account) => account.id === current.account.id);
      return updated ? { ...current, account: updated } : current;
    });
  }

  function accountRemoved(nextAccounts: AccountSummary[]) {
    setAccounts(nextAccounts);
    setDashboard(null);
    setError(null);
  }

  function deviceIdentityCompleted(nextDashboard: DashboardData) {
    setDashboard(nextDashboard);
    setAccounts((current) => current.map((account) => (
      account.id === nextDashboard.account.id ? nextDashboard.account : account
    )));
    setError(null);
  }

  async function closeWelcomeCloud() {
    setWelcomeCloudOpen(false);
    const result = await window.tendo.bootstrap();
    if (result.ok) {
      setAccounts(result.data.accounts);
      setDashboard(result.data.dashboard);
    }
  }

  const toggleTheme = () => setTheme((value) => value === 'light' ? 'dark' : 'light');

  if (booting) {
    return <div className="boot-screen"><div className="brand-lockup large"><span className="brand-mark"><span /><span /><span /></span><span>Tendo</span></div><span>Opening your attendance desk…</span></div>;
  }

  if (!dashboard) {
    return <><Welcome accounts={accounts} onLogin={login} onSelectAccount={selectAccount} onDemo={() => { setDashboard(demoDashboard); setError(null); }} onCloud={() => setWelcomeCloudOpen(true)} busy={busy || refreshing} error={activeError} theme={theme} onTheme={toggleTheme} />{welcomeCloudOpen && <CloudSettingsDialog onClose={() => void closeWelcomeCloud()} onProfilesImported={() => void closeWelcomeCloud()} />}</>;
  }

  return (
    <>
      <DashboardShell
        dashboard={dashboard}
        accounts={accounts}
        onAddAccount={() => { setLoginOpen(true); setError(null); }}
        onSelectAccount={selectAccount}
        onLogout={logout}
        onRefresh={refresh}
        refreshing={refreshing}
        theme={theme}
        onTheme={toggleTheme}
        error={activeError}
        onAccountsChanged={accountsChanged}
        onAccountRemoved={accountRemoved}
        onDetectionDisabled={(id) => setDashboard((value) =>
          value?.account.id === id ? { ...value, wifi: 'unknown' } : value)}
        onDeviceIdentityCompleted={deviceIdentityCompleted}
        notificationNavigation={notificationNavigation}
        onNotificationHandled={() => setNotificationNavigation(null)}
        cloudRevision={cloudRevisions[dashboard.account.id] ?? 0}
        profileRevision={profileRevisions[dashboard.account.id] ?? 0}
      />
      {loginOpen && (
        <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setLoginOpen(false)}>
          <section className="account-dialog" role="dialog" aria-modal="true" aria-label="Add account">
            <button className="dialog-close" onClick={() => setLoginOpen(false)} aria-label="Close"><Icon name="close" /></button>
            <LoginForm onLogin={login} onDemo={() => { setDashboard(demoDashboard); setLoginOpen(false); }} busy={busy} error={activeError} />
          </section>
        </div>
      )}
    </>
  );
}
