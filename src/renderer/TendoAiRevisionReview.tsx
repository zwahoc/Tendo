import { useEffect, useState, type FormEvent } from 'react';
import type { PaGoogleCalendar, PaRevisionBatch, PaRevisionBatchItem } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

function when(item: PaRevisionBatchItem): string {
  const date = new Date(`${item.plannerItem.dueDate}T${item.plannerItem.dueTime ?? '00:00'}:00+08:00`);
  return `${date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' })} MYT · ${item.plannerItem.studyDurationMinutes ?? 60} min`;
}

export function TendoAiRevisionReview({ accountId, initialBatch, onUpdated, onApplied, onOpenPlanner }: {
  accountId: string;
  initialBatch: PaRevisionBatch;
  onUpdated: (batch: PaRevisionBatch) => void;
  onApplied: () => void;
  onOpenPlanner: (itemId: string) => void;
}) {
  const [batch, setBatch] = useState(initialBatch);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [calendars, setCalendars] = useState<PaGoogleCalendar[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();

  useEffect(() => { setBatch(initialBatch); }, [initialBatch]);
  useEffect(() => {
    let active = true;
    void window.tendo.getPaGoogleStatus(accountId).then((result) => {
      if (active && result.ok) setCalendars(result.data.calendars.filter((calendar) =>
        calendar.selected && ['owner', 'writer'].includes(calendar.accessRole)));
    });
    return () => { active = false; };
  }, [accountId]);

  async function update(item: PaRevisionBatchItem, fields: Partial<{
    selected: boolean; copyToCalendar: boolean; calendarId: string | null;
    title: string; dueDate: string; dueTime: string; studyDurationMinutes: number;
  }>) {
    if (busy) return;
    setBusy(true); setError(null);
    const next = { selected: item.selected, copyToCalendar: item.copyToCalendar,
      calendarId: item.calendarId, title: item.plannerItem.title,
      dueDate: item.plannerItem.dueDate, dueTime: item.plannerItem.dueTime ?? '',
      studyDurationMinutes: item.plannerItem.studyDurationMinutes ?? 60, ...fields };
    const result = await window.tendo.updatePaRevisionBatch(accountId, batch.id, item.id, next);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setEditingId(null);
  }

  function saveEdit(event: FormEvent<HTMLFormElement>, item: PaRevisionBatchItem) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void update(item, { title: String(form.get('title') ?? '').trim(),
      dueDate: String(form.get('dueDate') ?? ''), dueTime: String(form.get('dueTime') ?? ''),
      studyDurationMinutes: Number(form.get('duration') ?? 60) });
  }

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await runApply('Saving the approved Revision Sessions',
      () => window.tendo.applyPaRevisionBatch(accountId, batch.id), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false);
    onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaRevisionBatch(accountId, batch.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false);
  }

  const selected = batch.items.filter((item) => item.selected);
  const calendarCount = selected.filter((item) => item.copyToCalendar).length;
  const count = selected.length + calendarCount;
  const groups = [...new Set(batch.items.map((item) => item.examPlannerItemId))].map((examId) => ({
    id: examId, title: batch.items.find((item) => item.examPlannerItemId === examId)!.examTitle,
    items: batch.items.filter((item) => item.examPlannerItemId === examId),
  }));
  const pending = batch.state === 'pending';
  const appliedCount = batch.items.filter((item) => item.selected && item.plannerState === 'applied').length;
  const failed = batch.items.filter((item) => item.selected && (item.plannerState === 'failed' || item.calendarState === 'failed'));
  if (batch.state === 'dismissed') return null;

  return <>
    <section className="pa-revision-summary">
      <strong>{batch.state === 'applied' ? 'Revision plan saved' : batch.state === 'partial' ? 'Revision plan needs attention' : 'Revision plan ready to review'}</strong>
      <p>{batch.items.length} Planner study session{batch.items.length === 1 ? '' : 's'} linked to {groups.length} Final Exam{groups.length === 1 ? '' : 's'}. Calendar copies are optional.</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>{pending ? 'Review all changes' : 'View results'}</button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-revision-dialog" titleId="pa-revision-title"
      descriptionId="pa-revision-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-revision-title">{pending ? 'Review proposed changes' : 'Revision plan results'}</h2>
      <p id="pa-revision-description" className="form-intro">{pending
        ? 'Choose and edit the sessions you want. Planner saves first; optional Google Calendar copies follow.'
        : `${appliedCount} Planner sessions saved. ${failed.length} action${failed.length === 1 ? '' : 's'} need attention.`}</p>
      <div className="pa-revision-groups">
        {groups.map((group) => <section key={group.id}><h3>{group.title}</h3>
          {group.items.map((item) => <article className="pa-revision-row" key={item.id}>
            {pending && <input type="checkbox" aria-label={`Include ${item.plannerItem.title}`}
              checked={item.selected} disabled={busy} onChange={(event) => void update(item, { selected: event.target.checked,
                copyToCalendar: event.target.checked && item.copyToCalendar })} />}
            <div><strong>{item.plannerItem.title}</strong><small>{when(item)}</small>
              {!pending && <small>{item.plannerState === 'applied' ? 'Saved in Planner' : item.error ?? 'Not saved'}
                {item.copyToCalendar && item.plannerState === 'applied' ? ` · Calendar: ${item.calendarState}` : ''}</small>}
              {batch.state === 'partial' && item.plannerState === 'applied' && item.calendarState === 'failed'
                && item.copyToCalendar && <div className="pa-revision-calendar-failure">
                  <small>{item.error} Check Google Calendar before retrying or skipping; the Planner session is already saved.</small>
                  <button type="button" disabled={busy} onClick={() => void update(item, { copyToCalendar: false, calendarId: null })}>Skip Calendar copy</button>
                </div>}
              {pending && item.selected && <label className="pa-revision-calendar-choice"><input type="checkbox" checked={item.copyToCalendar}
                disabled={busy || calendars.length === 0} onChange={(event) => void update(item, { copyToCalendar: event.target.checked,
                  calendarId: event.target.checked ? item.calendarId ?? calendars[0]?.id ?? null : null })} />
                <span>Also add to Google Calendar</span></label>}
              {pending && item.selected && item.copyToCalendar && calendars.length > 1 && <select aria-label={`Calendar for ${item.plannerItem.title}`}
                value={item.calendarId ?? ''} disabled={busy} onChange={(event) => void update(item, { calendarId: event.target.value })}>
                {calendars.map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.name}</option>)}</select>}
              {editingId === item.id && <form className="pa-revision-edit" onSubmit={(event) => saveEdit(event, item)}>
                <label>Title<input name="title" defaultValue={item.plannerItem.title} maxLength={160} required /></label>
                <label>Date<input name="dueDate" type="date" defaultValue={item.plannerItem.dueDate} required /></label>
                <label>Start time<input name="dueTime" type="time" defaultValue={item.plannerItem.dueTime ?? ''} required /></label>
                <label>Minutes<input name="duration" type="number" min={15} max={240} step={15} defaultValue={item.plannerItem.studyDurationMinutes ?? 60} required /></label>
                <button type="submit" disabled={busy}>Save session</button>
                <button type="button" onClick={() => setEditingId(null)}>Cancel</button>
              </form>}
            </div>
            {pending ? <button type="button" className="pa-revision-edit-button" disabled={busy}
              onClick={() => setEditingId(item.id)}>{editingId === item.id ? 'Editing' : 'Edit'}</button>
              : item.plannerState === 'applied' && <button type="button" className="pa-revision-edit-button"
                onClick={() => onOpenPlanner(item.plannerItem.id)}>Open in Planner</button>}
          </article>)}
        </section>)}
      </div>
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer">
        <span>{pending ? `${count} selected change${count === 1 ? '' : 's'}` : batch.state === 'partial' ? 'Saved changes remain in place.' : 'All selected changes completed.'}</span>
        {pending && <button type="button" className="secondary-button" disabled={busy} onClick={() => void dismiss()}>Discard plan</button>}
        {['pending', 'partial'].includes(batch.state) && <button type="button" className="primary-button" disabled={busy || (pending && count === 0)}
          onClick={() => void apply()}>{busy ? 'Applying…' : pending ? `Apply ${count} changes` : 'Retry unfinished changes'}</button>}
      </footer>
    </Dialog>}
  </>;
}
