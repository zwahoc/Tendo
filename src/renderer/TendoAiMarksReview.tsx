import { useEffect, useState } from 'react';
import type { GradeCoursePlan } from '../shared/contracts';
import type { PaMarksBatch, PaMarksBatchItem } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

const courseFields: Array<{ key: keyof GradeCoursePlan; label: string; suffix?: string }> = [
  { key: 'courseName', label: 'Course name' },
  { key: 'creditHours', label: 'Credit hours' },
  { key: 'targetPercent', label: 'Target', suffix: '%' },
  { key: 'finalExamWeight', label: 'Final exam weight', suffix: '%' },
  { key: 'projectedFinalPercent', label: 'Expected final mark', suffix: '%' },
  { key: 'manualGradePoint', label: 'Grade point override' },
];

function value(number: number | null | undefined, suffix = ''): string {
  return number == null ? 'Not set' : `${number}${suffix}`;
}

function differences(item: PaMarksBatchItem): Array<{ label: string; before: string; after: string }> {
  const changes: Array<{ label: string; before: string; after: string }> = [];
  for (const { key, label, suffix } of courseFields) {
    const before = item.before[key] as string | number | null;
    const after = item.after[key] as string | number | null;
    if (before !== after) changes.push({ label,
      before: typeof before === 'string' ? before : value(before, suffix),
      after: typeof after === 'string' ? after : value(after, suffix) });
  }
  for (const after of item.after.components) {
    const before = item.before.components.find((component) => component.id === after.id);
    if (!before) {
      changes.push({ label: `Add ${after.name}`, before: 'Not in plan', after: `${after.weight}% of coursework` });
      continue;
    }
    const label = after.name;
    if (before.name !== after.name) changes.push({ label: 'Component name', before: before.name, after: after.name });
    if (before.weight !== after.weight) changes.push({ label: `${label} weight`, before: `${before.weight}%`, after: `${after.weight}%` });
    if (before.score !== after.score) changes.push({ label: `${label} actual`, before: value(before.score), after: value(after.score) });
    if ((before.expectedScore ?? null) !== (after.expectedScore ?? null)) changes.push({ label: `${label} expected`,
      before: value(before.expectedScore), after: value(after.expectedScore) });
    if (before.maximum !== after.maximum) changes.push({ label: `${label} out of`,
      before: value(before.maximum), after: value(after.maximum) });
  }
  for (const before of item.before.components) {
    if (!item.after.components.some((component) => component.id === before.id)) {
      changes.push({ label: `Remove ${before.name}`, before: `${before.weight}% of coursework`, after: 'Not in plan' });
    }
  }
  return changes;
}

export function TendoAiMarksReview({ accountId, initialBatch, onUpdated, onApplied, onOpenMarks }: {
  accountId: string;
  initialBatch: PaMarksBatch;
  onUpdated: (batch: PaMarksBatch) => void;
  onApplied: () => void;
  onOpenMarks: () => void;
}) {
  const [batch, setBatch] = useState(initialBatch);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setBatch(initialBatch); }, [initialBatch]);

  async function select(itemId: string, selected: boolean) {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.selectPaMarksBatchItem(accountId, batch.id, itemId, selected);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data);
  }

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await runApply(`Saving changes to ${batch.items.filter((item) => item.selected).length} Marks plans`,
      () => window.tendo.applyPaMarksBatch(accountId, batch.id), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false); onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaMarksBatch(accountId, batch.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false);
  }

  if (batch.state === 'dismissed') return null;
  const pending = batch.state === 'pending';
  const selected = batch.items.filter((item) => item.selected);
  return <>
    <section className="pa-revision-summary">
      <strong>{batch.state === 'applied' ? 'Marks changes saved'
        : batch.state === 'partial' ? 'Marks changes need attention' : 'Marks changes ready to review'}</strong>
      <p>{batch.items.length} course plan{batch.items.length === 1 ? '' : 's'}. Official results stay unchanged.</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>{pending ? 'Review Marks changes' : 'View results'}</button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-marks-dialog" titleId="pa-marks-review-title"
      descriptionId="pa-marks-review-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-marks-review-title">{pending ? 'Review Marks changes' : 'Marks action results'}</h2>
      <p id="pa-marks-review-description" className="form-intro">{pending
        ? 'Choose the course plans to update. Tendo will check each plan again before saving.'
        : 'Applied changes are saved in Marks. Failed changes can be retried or excluded.'}</p>
      <div className="pa-planner-changes">
        {batch.items.map((item) => <article className="pa-planner-change" key={item.id}>
          <header>
            {(pending || batch.state === 'partial' && item.state === 'failed') && <input type="checkbox"
              checked={item.selected} disabled={busy} aria-label={`Include changes to ${item.before.courseCode}`}
              onChange={(event) => void select(item.id, event.target.checked)} />}
            <div><span>{item.before.courseCode}</span><strong>{item.before.courseName}</strong></div>
            {!pending && <small>{item.state === 'applied' ? 'Saved' : item.error ?? 'Not saved'}</small>}
          </header>
          <dl>{differences(item).map((change) => <div key={change.label}><dt>{change.label}</dt>
            <dd className="pa-planner-old">{change.before}</dd><dd>{change.after}</dd></div>)}</dl>
        </article>)}
      </div>
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer">
        <span>{selected.length} selected</span>
        {batch.state === 'applied' && <button type="button" className="secondary-button" onClick={onOpenMarks}>Open Marks</button>}
        {pending && <button type="button" className="secondary-button" disabled={busy} onClick={() => void dismiss()}>Discard proposal</button>}
        {['pending', 'partial'].includes(batch.state) && <button type="button" className="primary-button"
          disabled={busy || selected.length === 0} onClick={() => void apply()}>
          {busy ? 'Applying…' : pending ? `Apply ${selected.length} course plan${selected.length === 1 ? '' : 's'}` : 'Retry unfinished'}
        </button>}
      </footer>
    </Dialog>}
  </>;
}
