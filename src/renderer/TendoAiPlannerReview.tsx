import { useEffect, useState } from 'react';
import type { PlannerItem } from '../shared/contracts';
import type { PaPlannerBatch, PaPlannerBatchItem } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

const fields: Array<{ key: keyof PlannerItem; label: string }> = [
  { key: 'type', label: 'Type' }, { key: 'title', label: 'Title' }, { key: 'courseCode', label: 'Course' },
  { key: 'dueDate', label: 'Date' }, { key: 'dueTime', label: 'Time' }, { key: 'priority', label: 'Priority' },
  { key: 'studyDurationMinutes', label: 'Duration in minutes' },
  { key: 'status', label: 'Status' }, { key: 'notes', label: 'Notes' }, { key: 'link', label: 'Link' },
  { key: 'submissionUrl', label: 'Submission URL' }, { key: 'pinnedAt', label: 'Deadline Desk pin' },
  { key: 'notificationText', label: 'Notification text' },
  { key: 'remindersEnabled', label: 'Reminders' }, { key: 'reminders', label: 'Reminder times' },
  { key: 'attachmentPaths', label: 'Local files' },
  { key: 'attachmentReferences', label: 'Attachment links' },
];

function displayValue(item: PlannerItem | null, key: keyof PlannerItem): string {
  if (!item) return '—';
  if (key === 'pinnedAt') return item.pinnedAt ? 'Pinned' : 'Not pinned';
  if (key === 'remindersEnabled') return item.remindersEnabled === false ? 'Off' : 'On';
  if (key === 'reminders') return item.reminders?.length
    ? item.reminders.map((rule) => `${rule.amount} ${rule.unit} before${rule.atTime ? ` at ${rule.atTime}` : ''}`).join(', ') : 'None';
  if (key === 'attachmentPaths') return item.attachmentPaths.length
    ? item.attachmentPaths.map((path) => path.split(/[\\/]/).at(-1) ?? path).join(', ') : 'None';
  if (key === 'attachmentReferences') return item.attachmentReferences?.length
    ? item.attachmentReferences.map((reference) => `${reference.filename} (${reference.sourceDeviceLabel})`).join(', ') : 'None';
  return String(item[key] ?? '—');
}

function changes(item: PaPlannerBatchItem) {
  if (item.kind === 'remove') return [];
  return fields.filter(({ key }) => !item.before || displayValue(item.before, key) !== displayValue(item.after, key));
}

export function TendoAiPlannerReview({ accountId, initialBatch, onUpdated, onApplied, onOpenPlanner }: {
  accountId: string;
  initialBatch: PaPlannerBatch;
  onUpdated: (batch: PaPlannerBatch) => void;
  onApplied: () => void;
  onOpenPlanner: (itemId: string) => void;
}) {
  const [batch, setBatch] = useState(initialBatch);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setBatch(initialBatch); }, [initialBatch]);

  async function select(itemId: string, selected: boolean) {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.selectPaPlannerBatchItem(accountId, batch.id, itemId, selected);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setConfirmation('');
  }

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    const selectedCount = batch.items.filter((item) => item.selected).length;
    const result = await runApply(`Saving ${selectedCount} Planner change${selectedCount === 1 ? '' : 's'}`,
      () => window.tendo.applyPaPlannerBatch(accountId, batch.id, confirmation), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false); onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaPlannerBatch(accountId, batch.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false);
  }

  if (batch.state === 'dismissed') return null;
  const pending = batch.state === 'pending';
  const selected = batch.items.filter((item) => item.selected);
  const deleteCount = selected.filter((item) => item.kind === 'remove' && item.state !== 'applied').length;
  const required = `DELETE ${deleteCount} PLANNER ITEM${deleteCount === 1 ? '' : 'S'}`;
  const completed = selected.filter((item) => item.state === 'applied').length;
  return <>
    <section className="pa-revision-summary">
      <strong>{batch.state === 'applied' ? 'Planner changes saved'
        : batch.state === 'partial' ? 'Planner changes need attention' : 'Planner changes ready to review'}</strong>
      <p>{batch.state === 'applied'
        ? `${completed} Planner change${completed === 1 ? '' : 's'} saved.`
        : batch.state === 'partial'
          ? `${completed} of ${selected.length} selected changes saved. Review the unfinished changes.`
          : `${batch.items.length} proposed change${batch.items.length === 1 ? '' : 's'} ready for your review.`}</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>{pending ? 'Review Planner changes' : 'View results'}</button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-planner-dialog" titleId="pa-planner-review-title"
      descriptionId="pa-planner-review-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-planner-review-title">{pending ? 'Review Planner changes' : 'Planner action results'}</h2>
      <p id="pa-planner-review-description" className="form-intro">{pending
        ? 'Check each proposed change. Select only the ones you want saved.'
        : `${completed} of ${selected.length} selected change${selected.length === 1 ? '' : 's'} completed.`}</p>
      <div className="pa-planner-changes">
        {batch.items.map((item) => <article className="pa-planner-change" key={item.id}>
          <header>
            {(pending || batch.state === 'partial' && item.state === 'failed') && <input type="checkbox" checked={item.selected} disabled={busy}
              aria-label={`Include ${item.kind === 'remove' ? 'deletion of' : 'change to'} ${item.before?.title ?? item.after?.title}`}
              onChange={(event) => void select(item.id, event.target.checked)} />}
            <div><span>{item.kind === 'remove' ? 'Delete' : item.before ? 'Update' : 'Create'}</span>
              <strong>{item.after?.title ?? item.before?.title}</strong></div>
            {!pending && <small>{item.state === 'applied' ? 'Applied' : item.error ?? 'Not applied'}</small>}
          </header>
          {item.kind === 'remove' ? <p>This Planner item and its own notes, reminders, and links will be removed.
            {item.before?.attachmentPaths.length ? ' Local attachment files themselves are not deleted.' : ''}</p>
            : <dl>{changes(item).map(({ key, label }) => <div key={key}><dt>{label}</dt>
              {item.before && <dd className="pa-planner-old">{displayValue(item.before, key)}</dd>}
              <dd>{displayValue(item.after, key)}</dd></div>)}</dl>}
          {item.evictedPin && <p>Deadline Desk: pinning this item will unpin {item.evictedPin.title}.</p>}
          {item.after && item.before && item.after.attachmentPaths.length > item.before.attachmentPaths.length
            && <p>New files stay on this device. Cloud sync shares their names, paths, and source device, not the file contents.</p>}
          {item.after && item.before && (item.after.attachmentReferences?.length ?? 0) < (item.before.attachmentReferences?.length ?? 0)
            && <p>The Planner link will be removed. The file stays on its source device.</p>}
          {item.state === 'applied' && item.after && <button type="button" className="pa-revision-edit-button"
            onClick={() => onOpenPlanner(item.after!.id)}>Open in Planner</button>}
        </article>)}
      </div>
      {deleteCount > 0 && ['pending', 'partial'].includes(batch.state) && <label className="pa-planner-confirm">
        <strong>Type {required} to confirm deletion</strong>
        <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" />
      </label>}
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer">
        <span>{pending ? `${selected.length} selected` : 'Completed changes stay saved if another change fails.'}</span>
        {pending && <button type="button" className="secondary-button" disabled={busy} onClick={() => void dismiss()}>Discard proposal</button>}
        {['pending', 'partial'].includes(batch.state) && <button type="button" className="primary-button"
          disabled={busy || selected.length === 0 || (deleteCount > 0 && confirmation !== required)}
          onClick={() => void apply()}>{busy ? 'Applying…' : pending ? `Apply ${selected.length} change${selected.length === 1 ? '' : 's'}` : 'Retry unfinished'}</button>}
      </footer>
    </Dialog>}
  </>;
}
