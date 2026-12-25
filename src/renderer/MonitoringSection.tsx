import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { ClassSession, DashboardData, MonitoringData, NotificationNavigation, SessionStatus } from '../shared/contracts';
import { demoMonitoring } from './demo';
import { FormSection } from './FormSection';
import { SelectField } from './SelectField';
import { MALAYSIA_TIMEZONE, malaysiaDateKey, semesterWeekFor, semesterWindowFor } from './academic-calendar';

const statuses: SessionStatus[] = ['scheduled', 'attended', 'missed', 'on_leave', 'cancelled', 'replacement'];

function risk(rate: number): 'safe' | 'warning' | 'critical' {
  if (rate > 85) return 'safe';
  if (rate >= 80) return 'warning';
  return 'critical';
}

function shortDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  }).format(date);
}

function sessionDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function sessionClock(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function statusLabel(status: SessionStatus): string {
  if (status === 'attended') return 'Present';
  if (status === 'missed') return 'Absent';
  if (status === 'on_leave') return 'On leave';
  if (status === 'cancelled') return 'Not counted';
  if (status === 'replacement') return 'Replacement';
  return 'Upcoming / unconfirmed';
}

function classLabel(value: ClassSession['classType'], plural = false): string {
  const label = value === 'lecture' ? 'lecture' : value === 'tutorial' ? 'tutorial' : value === 'practical' ? 'practical' : 'class';
  return plural ? `${label}s` : label;
}

export function MonitoringSection({ dashboard, onData, navigation, onNavigationHandled, onSettings }: {
  dashboard: DashboardData;
  onData?: (data: MonitoringData) => void;
  navigation?: Extract<NotificationNavigation, { screen: 'courses'; action: 'session_details' | 'course_details' }> | null;
  onNavigationHandled?: () => void;
  onSettings?: () => void;
}) {
  const [data, setData] = useState<MonitoringData | null>(dashboard.isDemo ? demoMonitoring : null);
  const [loading, setLoading] = useState(!dashboard.isDemo);
  const [error, setError] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [selectedSession, setSelectedSession] = useState<ClassSession | null>(null);

  useEffect(() => {
    if (dashboard.isDemo) {
      setData(demoMonitoring);
      setLoading(false);
      return;
    }
    let active = true;
    void (async () => {
      setLoading(true);
      const result = await window.tendo.getMonitoring(dashboard.account.id, true);
      if (!active) return;
      setLoading(false);
      if (result.ok) setData(result.data);
      else setError(result.message);
    })();
    return () => { active = false; };
  }, [dashboard.account.id, dashboard.isDemo, dashboard.recentReceipts[0]?.id, dashboard.updatedAt]);

  useEffect(() => { if (data) onData?.(data); }, [data, onData]);

  useEffect(() => {
    if (!selectedSession || !data) return;
    const refreshed = data.sessions.find((session) => session.id === selectedSession.id);
    if (refreshed && refreshed !== selectedSession) setSelectedSession(refreshed);
  }, [data, selectedSession]);

  useEffect(() => {
    if (!data || !navigation) return;
    if (navigation.action === 'session_details') {
      const session = data.sessions.find((item) => item.id === navigation.sessionId);
      if (!session) return;
      setSelectedSession(session);
    } else {
      if (!data.courses.some((course) => course.courseCode === navigation.courseCode)) return;
      requestAnimationFrame(() => document.getElementById(`course-${navigation.courseCode}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
    onNavigationHandled?.();
  }, [data, navigation, onNavigationHandled]);

  const sorted = useMemo(() => data?.courses.slice().sort((a, b) => Number(Boolean(a.ratePending)) - Number(Boolean(b.ratePending)) || a.rate - b.rate) ?? [], [data]);
  const semester = useMemo(() => semesterWindowFor(data?.sessions ?? [], Boolean(dashboard.isDemo)), [dashboard.isDemo, data?.sessions]);

  async function saveSession(session: ClassSession): Promise<boolean> {
    if (dashboard.isDemo) {
      setData((current) => {
        if (!current) return current;
        const existing = current.courses.find((course) => course.courseCode === session.courseCode);
        const courses = existing
          ? current.courses.map((course) => course.courseCode === session.courseCode
            ? { ...course, sessions: [...course.sessions.filter((item) => item.id !== session.id), session], remainingHours: course.remainingHours + (course.sessions.some((item) => item.id === session.id) ? 0 : session.durationMinutes / 60), scheduledHours: course.scheduledHours + (course.sessions.some((item) => item.id === session.id) ? 0 : session.durationMinutes / 60) }
            : course)
          : [...current.courses, {
            courseCode: session.courseCode, courseName: session.courseName, rate: 0, passesUpstream: false,
            scheduledHours: session.durationMinutes / 60, attendedHours: 0, missedHours: 0,
            remainingHours: session.durationMinutes / 60, absenceHoursLeft: session.durationMinutes / 60 * 0.2,
            absenceClassesLeft: [{ classType: session.classType, typicalDurationMinutes: session.durationMinutes, classesLeft: 0 }], upstreamTotals: [], sessions: [session],
          }];
        return { ...current, sessions: [...current.sessions.filter((item) => item.id !== session.id), session], courses };
      });
      return true;
    }
    const result = await window.tendo.saveManualSession(session);
    if (result.ok) {
      setData(result.data);
      return true;
    }
    setError(result.message);
    return false;
  }

  async function changeStatus(session: ClassSession, status: SessionStatus) {
    const adjusted = { ...session, status, statusSource: 'manual' as const, takenAt: status === 'attended' ? new Date().toISOString() : null };
    if (await saveSession(adjusted)) setSelectedSession(adjusted);
  }

  async function addManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const startInput = String(form.get('startsAt'));
    const endInput = String(form.get('endsAt'));
    const startsAt = `${startInput}:00+08:00`;
    const endsAt = `${endInput}:00+08:00`;
    const durationMinutes = Math.round((new Date(endsAt).valueOf() - new Date(startsAt).valueOf()) / 60_000);
    if (durationMinutes <= 0) {
      setManualError('Choose an end time later than the start time.');
      return;
    }
    setManualError(null);
    const saved = await saveSession({
      id: crypto.randomUUID(), accountId: dashboard.account.id,
      courseCode: String(form.get('courseCode')).trim(), courseName: String(form.get('courseName')).trim(),
      classType: String(form.get('classType')) as ClassSession['classType'], startsAt, endsAt,
      venue: String(form.get('venue')).trim(), lecturer: String(form.get('lecturer')).trim(),
      status: 'scheduled', statusSource: 'manual', durationMinutes, replacement: false, takenAt: null,
    });
    if (saved) setManualOpen(false);
  }

  return (
    <section className="section-block monitoring-section">
      <div className="section-heading">
        <div><span className="eyebrow">Course punchcards</span><h2>The 80% line, measured in hours</h2></div>
        <div className="section-actions"><span>{data?.source ?? 'loading'}</span>{onSettings && <button className="attendance-alert-shortcut" type="button" aria-label="Configure attendance alerts" onClick={onSettings}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg></button>}<button className="primary-button compact" onClick={() => { setManualError(null); setManualOpen(true); }}>＋ Manual session</button></div>
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {data?.message && <div className="cache-banner">{data.message}</div>}
      {loading ? <div className="large-empty"><strong>Reading the semester timetable…</strong></div> : sorted.length === 0 ? (
        <div className="large-empty"><strong>No timetable sessions yet.</strong><span>Add a manual session now; TARUMT sync will replace only upstream-owned rows later.</span></div>
      ) : (
        <div className="monitor-grid">
          {sorted.map((course) => {
            const state = course.ratePending ? 'pending' : risk(course.rate);
            return (
              <article id={`course-${course.courseCode}`} className={`monitor-card risk-${state}`} key={course.courseCode}>
                <div className="monitor-card-summary">
                  <span><small>{course.courseCode}</small><strong>{course.courseName}</strong></span>
                  <span className={`rate-stamp risk-${state}`} aria-label={course.ratePending ? 'Attendance rate pending' : `${course.rate}% attendance`}><strong>{course.ratePending ? '–' : course.rate}</strong>{!course.ratePending && <i>%</i>}</span>
                </div>
                <div className="session-punches monitor-punches" aria-label={`${course.courseCode} session history`}>
                  {course.sessions.map((session) => <button type="button" key={session.id} className={session.status} title={`${shortDate(session.startsAt)} · ${statusLabel(session.status)}`} aria-label={`${shortDate(session.startsAt)} · ${statusLabel(session.status)} · show details`} onClick={() => setSelectedSession(session)} />)}
                </div>
                <div className="absence-budget">
                  <span><strong>{course.absenceHoursLeft}h</strong> absence room left</span>
                  <span>{course.attendedHours}h attended · {course.missedHours}h missed · {course.remainingHours}h ahead</span>
                </div>
                {course.absenceClassesLeft.length > 0 && <div className="absence-class-budget"><small>Equivalent classes left</small><div className="absence-class-options">{course.absenceClassesLeft.map((allowance) => <div className="absence-class-option" key={allowance.classType}><strong>{allowance.classesLeft}</strong><span><b>{classLabel(allowance.classType, allowance.classesLeft !== 1)}</b><small>{allowance.typicalDurationMinutes / 60}h each</small></span></div>)}</div><p>Pick one estimate—each uses the same {course.absenceHoursLeft}h allowance.</p></div>}
                {course.upstreamTotals.length > 0 && <div className="upstream-attendance" aria-label={`${course.courseCode} TARUMT attendance totals`}><small>TARUMT record</small><div>{course.upstreamTotals.map((total) => <span key={total.classType}><strong>{total.classType === 'lecture' ? 'L' : total.classType === 'tutorial' ? 'T' : total.classType === 'practical' ? 'P' : 'O'}</strong>{total.present} present · {total.absent} absent{total.onLeave > 0 ? ` · ${total.onLeave} leave` : ''}</span>)}</div></div>}
              </article>
            );
          })}
        </div>
      )}

      {selectedSession && <SessionDetailDialog session={selectedSession} week={semesterWeekFor(malaysiaDateKey(selectedSession.startsAt), semester)} onStatus={(status) => changeStatus(selectedSession, status)} onClose={() => setSelectedSession(null)} />}

      {manualOpen && (
        <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setManualOpen(false)}>
          <form className="editor-dialog manual-session-dialog" onSubmit={addManual} role="dialog" aria-modal="true" aria-labelledby="manual-session-title">
            <button className="dialog-close" type="button" onClick={() => setManualOpen(false)} aria-label="Close">×</button>
            <header className="manual-session-header">
              <span className="eyebrow">Timetable fallback</span>
              <h2 id="manual-session-title">Add a session</h2>
              <p>Use this only when a class is missing from the TARUMT timetable.</p>
            </header>
            <div className="guided-form manual-session-form">
              <FormSection step="01" title="Class">
                <div className="manual-course-fields">
                  <label><span>Course code</span><input name="courseCode" autoComplete="off" placeholder="e.g. BMSE3153" required /></label>
                  <label><span>Course name</span><input name="courseName" autoComplete="off" placeholder="e.g. Software Project Management" required /></label>
                </div>
              </FormSection>
              <FormSection step="02" title="Schedule">
                <div className="manual-time-fields">
                  <label><span>Starts</span><input name="startsAt" type="datetime-local" placeholder="Select start date and time" required /></label>
                  <label><span>Ends</span><input name="endsAt" type="datetime-local" placeholder="Select end date and time" required /></label>
                </div>
              </FormSection>
              <FormSection step="03" title="Details" optional>
                <div className="manual-detail-fields">
                  <SelectField label="Class type" name="classType" defaultValue="lecture" options={[{ value: 'lecture', label: 'Lecture' }, { value: 'tutorial', label: 'Tutorial' }, { value: 'practical', label: 'Practical' }, { value: 'other', label: 'Other' }]} />
                  <label><span>Venue</span><input name="venue" autoComplete="off" placeholder="e.g. D203F (Block D)" /></label>
                  <label className="manual-field-wide"><span>Lecturer</span><input name="lecturer" autoComplete="off" placeholder="Lecturer name" /></label>
                </div>
              </FormSection>
            </div>
            {manualError && <div className="inline-error manual-session-error" role="alert">{manualError}</div>}
            <footer className="manual-session-footer"><small>Saved only in Tendo · TARUMT is not changed</small><button className="primary-button" type="submit">Save session</button></footer>
          </form>
        </div>
      )}
    </section>
  );
}

export function SessionDetailDialog({ session, week = null, onStatus, onClose }: { session: ClassSession; week?: number | null; onStatus?: (status: SessionStatus) => void | Promise<void>; onClose: () => void }) {
  const detail = session.attendanceDetail;
  const [adjusting, setAdjusting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => setAdjusting(false), [session.id]);

  async function adjustStatus(status: string) {
    if (!onStatus) return;
    setSaving(true);
    await onStatus(status as SessionStatus);
    setSaving(false);
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="editor-dialog session-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="session-detail-title">
        <button className="dialog-close" type="button" onClick={onClose} aria-label="Close">×</button>
        <span className="eyebrow">Attendance punch</span><h2 id="session-detail-title">{statusLabel(session.status)}</h2>
        <div className={`session-status-banner ${session.status}`}><span>{session.courseCode}</span><strong>{session.courseName}</strong></div>
        <dl className="session-detail-grid">
          <div className="session-schedule-card">
            <span className="session-week-stamp">{week ? `Week ${week}` : 'Week unavailable'}</span>
            <div><dt>Date</dt><dd>{sessionDate(session.startsAt)}</dd></div>
            <div className="session-time-range"><dt>Time</dt><dd><time dateTime={session.startsAt}>{sessionClock(session.startsAt)}</time><i aria-hidden="true">→</i><time dateTime={session.endsAt}>{sessionClock(session.endsAt)}</time></dd></div>
          </div>
          <div><dt>Class</dt><dd>{classLabel(session.classType)} · {session.durationMinutes / 60}h</dd></div>
          <div><dt>Venue</dt><dd>{session.venue}</dd></div>
          <div><dt>Lecturer</dt><dd>{session.lecturer}</dd></div>
          <div><dt>Status source</dt><dd>{session.statusSource === 'upstream' ? 'TARUMT record' : session.statusSource === 'manual' ? 'Local adjustment' : 'Derived from TARUMT records'}</dd></div>
          {session.takenAt && <div><dt>Recorded at</dt><dd>{shortDate(session.takenAt)}</dd></div>}
          {detail?.name && <div><dt>Recorded name</dt><dd>{detail.name}</dd></div>}
          {detail?.remark && <div><dt>Remark</dt><dd>{detail.remark}</dd></div>}
        </dl>
        {session.status === 'cancelled' && <div className="not-counted-note">This finished timetable class is absent from TARUMT’s refreshed attendance record, so Tendo does not count it as an absence.</div>}
        {!detail && session.status === 'scheduled' && <div className="not-counted-note neutral">TARUMT has not published an attendance result for this class yet.</div>}
        {onStatus && <div className={`session-adjustment${adjusting ? ' is-open' : ''}`}>
          <button className="session-adjustment-trigger" type="button" aria-expanded={adjusting} onClick={() => setAdjusting((value) => !value)}><span><strong>Adjust local status</strong><small>Only if this record needs a manual correction</small></span><b aria-hidden="true">{adjusting ? '−' : '+'}</b></button>
          {adjusting && <div className="session-adjustment-body"><p>This changes Tendo’s local record only. It does not update TARUMT, and the session will be labelled as a local adjustment.</p><SelectField label="Local status" value={session.status} disabled={saving} onChange={(value) => void adjustStatus(value)} options={statuses.map((status) => ({ value: status, label: statusLabel(status) }))} /></div>}
        </div>}
        <button className="primary-button full" type="button" onClick={onClose}>Close details</button>
      </div>
    </div>
  );
}
