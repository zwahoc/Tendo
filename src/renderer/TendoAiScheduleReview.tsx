import { useEffect, useRef, useState } from 'react';
import type { PaSchedulePlan } from '../shared/pa';
import { Dialog } from './Dialog';

function sessionTime(value: string): string {
  return new Date(value).toLocaleTimeString(undefined, { timeZone: 'Asia/Kuala_Lumpur', hour: 'numeric', minute: '2-digit' });
}

export function TendoAiScheduleReview({ accountId, initialPlan, onUpdated, onFinished }: {
  accountId: string; initialPlan: PaSchedulePlan; onUpdated: (plan: PaSchedulePlan) => void; onFinished: () => void;
}) {
  const [plan, setPlan] = useState(initialPlan), [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null), [page, setPage] = useState(0);
  const callbacks = useRef({ onUpdated, onFinished }); callbacks.current = { onUpdated, onFinished };
  useEffect(() => { setPlan(initialPlan); }, [initialPlan]);
  useEffect(() => {
    if (!['queued', 'running'].includes(plan.state)) return;
    let live = true, fetching = false;
    const refresh = async () => {
      if (fetching) return; fetching = true;
      try {
        const result = await window.tendo.listPaSchedulePlans(accountId, plan.chatId);
        const next = result.ok ? result.data.find((item) => item.id === plan.id) : null;
        if (live && next) {
          setPlan(next); callbacks.current.onUpdated(next);
          if (['applied', 'paused'].includes(next.state)) callbacks.current.onFinished();
        }
      } catch { if (live) setError('Could not refresh queue progress. Reopen the review to check its stored state.'); }
      finally { fetching = false; }
    };
    const timer = setInterval(() => void refresh(), 1500); void refresh();
    return () => { live = false; clearInterval(timer); };
  }, [accountId, plan.id, plan.chatId, plan.state]);
  const plannerDone = plan.sessions.filter((session) => session.plannerState === 'applied').length;
  const calendarDone = plan.jobs.filter((job) => job.state === 'applied').length;
  const calendarTotal = plan.jobs.filter((job) => job.state !== 'skipped').length;
  const selected = plan.sessions.filter((session) => session.selected);
  const dates = [...new Set(plan.sessions.map((session) => session.date))];
  const visibleDates = dates.slice(page * 7, page * 7 + 7);
  const running = ['running', 'queued'].includes(plan.state);
  async function act(operation: 'apply' | 'pause' | 'dismiss', sessionId?: string, selected?: boolean) {
    if (busy) return; setBusy(true); setError(null);
    try {
      const result = sessionId ? await window.tendo.selectPaScheduleSession(accountId, plan.id, sessionId, Boolean(selected))
        : operation === 'apply' ? await window.tendo.applyPaSchedulePlan(accountId, plan.id)
          : operation === 'pause' ? await window.tendo.pausePaSchedulePlan(accountId, plan.id)
            : await window.tendo.dismissPaSchedulePlan(accountId, plan.id);
      if (!result.ok) { setError(result.message); return; }
      setPlan(result.data); onUpdated(result.data);
      if (operation === 'apply') setOpen(false);
      if (['paused', 'dismissed', 'applied'].includes(result.data.state) && !sessionId) onFinished();
    } catch { setError('Could not confirm the queue operation. Recheck the stored plan before retrying.'); }
    finally { setBusy(false); }
  }
  return <>
    <section className="pa-revision-summary">
      <strong>{plan.state === 'applied' ? 'Schedule Plan saved' : plan.state === 'dismissed'
        ? plan.supersededBy ? 'Schedule Plan superseded' : plan.approvedAt ? 'Remaining schedule work cancelled' : 'Schedule Plan discarded'
          : running ? 'Schedule queue running' : plan.state === 'paused' ? 'Schedule queue needs attention' : 'Schedule Plan ready for review'}</strong>
      <p>{plan.intent.title} · {selected.length} sessions · {plan.intent.mode === 'recurring' ? 'Fixed recurring series' : 'Flexible individual sessions'}</p>
      {plan.approvedAt && <p role="status">{plannerDone} Planner sessions saved; {calendarDone}/{calendarTotal} Google {plan.intent.mode === 'recurring' ? 'series' : 'events'} confirmed.</p>}
      {(plan.error || error) && <p className="pa-review-error" role="alert">{error ?? plan.error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>{plan.state === 'pending' ? 'Review Schedule Plan' : 'View schedule progress'}</button>
      {running && <button type="button" className="secondary-button" disabled={busy} onClick={() => void act('pause')}>Pause queue</button>}
    </section>
    {open && <Dialog className="editor-dialog wide pa-schedule-dialog" titleId={`schedule-title-${plan.id}`}
      descriptionId={`schedule-description-${plan.id}`} onClose={() => setOpen(false)}>
      <button type="button" className="dialog-close" aria-label="Close" onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id={`schedule-title-${plan.id}`}>Review Schedule Plan</h2>
      <p id={`schedule-description-${plan.id}`} className="form-intro">{plan.intent.startDate} through {plan.intent.endDate}, inclusive.
        {plan.intent.mode === 'recurring' ? ' Google receives fixed recurring series, not individual events.' : ' Each session can use a different available time.'}
        {plan.state === 'pending' ? ' Nothing is saved until Apply.' : ' Completed records are not undone by pausing or cancelling remaining work.'}</p>
      <dl className="pa-combined-details">
        <div><dt>Destinations</dt><dd>{[plan.intent.planner ? 'Planner' : '', plan.intent.calendar ? 'Google Calendar' : ''].filter(Boolean).join(' and ')}</dd></div>
        {plan.intent.calendar && <div><dt>Calendar</dt><dd>{plan.intent.calendarId}</dd></div>}
        {plan.intent.calendar && <div><dt>Calendar records</dt><dd>{calendarTotal} {plan.intent.mode === 'recurring' ? 'recurring series' : 'individual events'}</dd></div>}
        <div><dt>Duration</dt><dd>{plan.intent.durationMinutes} minutes per session</dd></div>
        <div><dt>Pattern</dt><dd>Every {plan.intent.interval} {plan.intent.frequency === 'daily' ? 'day(s)' : plan.intent.frequency === 'weekly'
          ? 'week(s)' : plan.intent.frequency === 'monthly' ? 'month(s)' : 'year(s)'}, on {plan.intent.weekdays.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')}</dd></div>
        <div><dt>Excluded times</dt><dd>{plan.intent.excludedTimes.map((item) => `${item.start} to ${item.end}`).join(', ') || 'None specified'}</dd></div>
      </dl>
      <div className="pa-schedule-days" tabIndex={0} role="region" aria-label="Planned sessions">{visibleDates.map((date) => <section key={date}>
        <h3>{date}</h3>{plan.sessions.filter((session) => session.date === date).map((session) => <label key={session.id} className="pa-schedule-session">
          {plan.state === 'pending' && plan.intent.mode === 'flexible' && <input type="checkbox" checked={session.selected}
            aria-label={`Include session on ${date} at ${sessionTime(session.startsAt)}`}
            disabled={busy} onChange={(event) => void act('apply', session.id, event.target.checked)} />}
          <span>{sessionTime(session.startsAt)} to {sessionTime(session.endsAt)} MYT<small>{session.plannerState === 'applied'
            ? 'Planner saved' : session.selected ? 'Selected' : 'Excluded'}</small></span>
        </label>)}
      </section>)}</div>
      <nav className="pa-schedule-pagination" aria-label="Schedule days">
        <button type="button" className="secondary-button" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous days</button>
        <span>{Math.min(page * 7 + 1, dates.length)} to {Math.min(page * 7 + 7, dates.length)} of {dates.length} days</span>
        <button type="button" className="secondary-button" disabled={(page + 1) * 7 >= dates.length} onClick={() => setPage((value) => value + 1)}>Next days</button>
      </nav>
      {plan.intent.mode === 'recurring' && <p>To change the repeating pattern or individual dates, reply in chat before Apply.</p>}
      {(error || plan.error) && <p role="alert" className="pa-error">{error ?? plan.error}</p>}
      <footer className="pa-revision-footer">
        {running ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void act('pause')}>Pause queue</button>
          : !['applied', 'dismissed'].includes(plan.state) && <button type="button" className="secondary-button" disabled={busy}
            onClick={() => void act('dismiss')}>{plan.approvedAt ? 'Cancel remaining work' : 'Discard plan'}</button>}
        {['pending', 'paused'].includes(plan.state) && <button type="button" className="primary-button" disabled={busy || !selected.length}
          onClick={() => void act('apply')}>{plan.approvedAt ? 'Retry remaining work' : `Apply ${selected.length} sessions`}</button>}
      </footer>
    </Dialog>}
  </>;
}
