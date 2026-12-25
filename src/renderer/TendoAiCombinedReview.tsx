import { useEffect, useState } from 'react';
import type { PlannerItem } from '../shared/contracts';
import type { PaCalendarProposal, PaPlannerBatch } from '../shared/pa';
import { Dialog } from './Dialog';
import { calendarWhen } from './TendoAiCalendarReview';
import { usePaReviewExecution } from './pa-review-execution';
import { TendoAiCalendarDeletionDetails } from './TendoAiCalendarDeletionDetails';

const previewFields: Array<{ key: keyof PlannerItem; label: string }> = [
  { key: 'title', label: 'Title' }, { key: 'type', label: 'Type' }, { key: 'courseCode', label: 'Course' },
  { key: 'dueDate', label: 'Date' }, { key: 'dueTime', label: 'Time' }, { key: 'priority', label: 'Priority' },
  { key: 'studyDurationMinutes', label: 'Duration in minutes' },
  { key: 'status', label: 'Status' }, { key: 'notes', label: 'Notes' }, { key: 'link', label: 'Link' },
  { key: 'submissionUrl', label: 'Submission URL' }, { key: 'pinnedAt', label: 'Deadline Desk pin' },
  { key: 'notificationText', label: 'Notification text' }, { key: 'remindersEnabled', label: 'Reminders' },
  { key: 'reminders', label: 'Reminder times' }, { key: 'attachmentPaths', label: 'Local files' },
  { key: 'attachmentReferences', label: 'Attachment links' },
];

function display(value: unknown): string {
  if (value == null || value === '') return 'Not set';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (Array.isArray(value)) return value.length ? value.map((item) => typeof item === 'string' ? item : JSON.stringify(item)).join(', ') : 'None';
  return String(value);
}

export function TendoAiCombinedReview({ accountId, initialPlanner, initialCalendar, onPlannerUpdated,
  onCalendarUpdated, onApplied, onCalendarApplyFailed }: {
  accountId: string;
  initialPlanner: PaPlannerBatch;
  initialCalendar: PaCalendarProposal;
  onPlannerUpdated: (batch: PaPlannerBatch) => void;
  onCalendarUpdated: (proposal: PaCalendarProposal) => void;
  onApplied: () => void;
  onCalendarApplyFailed?: () => void;
}) {
  const [planner, setPlanner] = useState(initialPlanner);
  const [calendar, setCalendar] = useState(initialCalendar);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setPlanner(initialPlanner); }, [initialPlanner]);
  useEffect(() => { setCalendar(initialCalendar); }, [initialCalendar]);
  if (planner.state === 'dismissed' && calendar.state === 'dismissed') return null;

  const selected = planner.items.filter((item) => item.selected);
  const deleteCount = selected.filter((item) => item.kind === 'remove' && item.state !== 'applied').length;
  const required = `DELETE ${deleteCount} PLANNER ITEM${deleteCount === 1 ? '' : 'S'}`;
  const complete = planner.state === 'applied' && calendar.state === 'applied';

  async function select(itemId: string, included: boolean) {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.selectPaPlannerBatchItem(accountId, planner.id, itemId, included);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setPlanner(result.data); onPlannerUpdated(result.data); setConfirmation('');
  }

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      if (calendar.kind === 'delete' && calendar.state !== 'applied') {
        const saved = await runApply(`Deleting the approved Google Calendar scope: ${calendar.title}`,
          () => window.tendo.applyPaCalendarProposal(accountId, calendar.id), () => setOpen(false));
        if (!saved.ok) {
          setError(`Google deletion was not confirmed; Planner was left unchanged: ${saved.message}`);
          const stored = await window.tendo.listPaCalendarProposals?.(accountId, calendar.chatId).catch(() => null);
          const latest = stored?.ok ? stored.data.find((item) => item.id === calendar.id) : null;
          if (latest) { setCalendar(latest); onCalendarUpdated(latest); }
          onCalendarApplyFailed?.(); setOpen(false); return;
        }
        setCalendar(saved.data); onCalendarUpdated(saved.data);
        void window.tendo.refreshPaGoogleEvents(accountId);
      }
      if (planner.state !== 'applied') {
        const saved = await runApply('Saving the approved Planner changes',
          () => window.tendo.applyPaPlannerBatch(accountId, planner.id, confirmation), () => setOpen(false));
        if (!saved.ok) {
          setError(calendar.kind === 'delete'
            ? `Google deletion is confirmed, but Planner removal needs attention: ${saved.message}` : saved.message);
          if (calendar.kind === 'delete') onCalendarApplyFailed?.();
          return;
        }
        setPlanner(saved.data); onPlannerUpdated(saved.data);
        onApplied();
        if (saved.data.state !== 'applied') {
          setError(calendar.kind === 'delete'
            ? 'Google deletion is confirmed, but Planner did not finish. Retry only the remaining Planner removal.'
            : 'Planner did not finish. Google Calendar was left unchanged. Review the Planner result before retrying.');
          setOpen(false);
          return;
        }
      }
      if (calendar.kind !== 'delete' && calendar.state !== 'applied') {
        const saved = await runApply(`Updating Google Calendar: ${calendar.title}`,
          () => window.tendo.applyPaCalendarProposal(accountId, calendar.id), () => setOpen(false));
        if (!saved.ok) {
          setError(`Planner is saved, but the Calendar change was not confirmed: ${saved.message} Check Google Calendar before retrying.`);
          onCalendarApplyFailed?.();
          setOpen(false);
          return;
        }
        setCalendar(saved.data); onCalendarUpdated(saved.data);
        void window.tendo.refreshPaGoogleEvents(accountId);
      }
      setOpen(false);
    } finally { setBusy(false); }
  }

  return <>
    <section className="pa-revision-summary">
      <strong>{complete ? 'Planner and Calendar changes saved'
        : calendar.kind === 'delete' && calendar.state === 'applied' ? 'Google deletion confirmed; Planner needs attention'
        : planner.state === 'applied' ? 'Planner saved; Calendar needs attention'
          : planner.state === 'partial' ? 'Planner needs attention; Calendar unchanged'
            : 'Planner and Calendar changes ready'}</strong>
      <p>{selected.length} Planner change{selected.length === 1 ? '' : 's'} and one Google Calendar {calendar.kind === 'move' ? 'move' : calendar.kind === 'delete' ? 'deletion' : 'event'}.</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
        {complete ? 'View results' : 'Review both changes'}
      </button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-combined-dialog" titleId={`pa-combined-title-${planner.id}`}
      descriptionId={`pa-combined-description-${planner.id}`} onClose={() => setOpen(false)}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id={`pa-combined-title-${planner.id}`}>Review both changes</h2>
      <p id={`pa-combined-description-${planner.id}`} className="form-intro">
        {calendar.kind === 'delete'
          ? 'Google deletion is confirmed first. If Google cannot confirm it, Planner stays unchanged. Retry skips completed work.'
          : 'Planner saves first. If Google Calendar cannot be changed, Tendo keeps the Planner result and shows what needs retry.'}
      </p>
      <div className="pa-combined-sections">
        <section><h3>Planner</h3>{planner.items.map((item) => <div className="pa-combined-item" key={item.id}>
          {planner.state === 'pending' && <label className="pa-combined-choice"><input type="checkbox" checked={item.selected}
            disabled={busy} onChange={(event) => void select(item.id, event.target.checked)} /> Include this change</label>}
          <strong>{item.after?.title ?? item.before?.title ?? 'Planner item'}</strong>
          <small>{item.state === 'applied' ? 'Saved' : item.state === 'failed' ? item.error ?? 'Needs attention' : 'Not saved yet'}</small>
          {item.kind === 'remove' ? <p>Delete this Planner item.</p> : <dl className="pa-combined-details">
            {previewFields.filter(({ key }) => JSON.stringify(item.before?.[key] ?? null) !== JSON.stringify(item.after?.[key] ?? null))
              .map(({ key, label }) => <div key={key}><dt>{label}</dt><dd>{display(item.before?.[key])} → {display(item.after?.[key])}</dd></div>)}
          </dl>}
        </div>)}</section>
        <section><h3>Google Calendar</h3><div className="pa-combined-item">
          <strong>{calendar.title}</strong><small>{calendar.state === 'applied' ? 'Saved' : 'Not changed yet'}</small>
          <dl className="pa-combined-details"><div><dt>Calendar</dt><dd>{calendar.deletion?.calendarName ?? calendar.calendarId}</dd></div>
            {calendar.kind === 'move' && calendar.previousStartsAt && <div><dt>Current</dt><dd>{calendarWhen(calendar.previousStartsAt)} – {calendar.previousEndsAt ? calendarWhen(calendar.previousEndsAt) : ''}</dd></div>}
            <div><dt>{calendar.kind === 'delete' ? 'Selected event' : 'Proposed'}</dt><dd>{calendarWhen(calendar.startsAt)} – {calendarWhen(calendar.endsAt)}</dd></div>
            {calendar.kind === 'delete' && <TendoAiCalendarDeletionDetails proposal={calendar} formatWhen={calendarWhen} />}
          </dl></div></section>
      </div>
      {deleteCount > 0 && planner.state !== 'applied' && <label className="pa-planner-confirm">
        Type {required} to confirm<input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
      </label>}
      {error && <p role="alert" className="pa-error">{error}</p>}
      {!complete && <footer className="pa-revision-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setOpen(false)}>Not now</button>
        <button type="button" className="primary-button" disabled={busy || planner.state !== 'applied' && selected.length === 0
          || deleteCount > 0 && confirmation !== required}
          onClick={() => void apply()}>{busy ? 'Applying…' : calendar.kind === 'delete' && calendar.state === 'applied'
            ? 'Retry Planner removal' : planner.state === 'applied' ? 'Retry Calendar change' : 'Apply both changes'}</button>
      </footer>}
    </Dialog>}
  </>;
}
