import { useEffect, useState } from 'react';
import type { PaMarksPlanProposal } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

export function TendoAiMarksPlanReview({ accountId, initialProposal, onUpdated, onApplied, onOpenMarks }: {
  accountId: string;
  initialProposal: PaMarksPlanProposal;
  onUpdated: (proposal: PaMarksPlanProposal) => void;
  onApplied: () => void;
  onOpenMarks: () => void;
}) {
  const [proposal, setProposal] = useState(initialProposal);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setProposal(initialProposal); }, [initialProposal]);

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await runApply(proposal.kind === 'delete' ? 'Removing the approved Marks plan' : 'Creating the approved Marks plan',
      () => window.tendo.applyPaMarksPlanProposal(accountId, proposal.id, confirmation), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
    if (result.data.state === 'applied') onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaMarksPlanProposal(accountId, proposal.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
  }

  if (proposal.state === 'dismissed') return null;
  const course = proposal.after ?? proposal.before;
  const required = `DELETE ${proposal.before?.courseCode} MARKS PLAN`;
  return <>
    <section className="pa-revision-summary">
      <strong>{proposal.state === 'applied' ? proposal.kind === 'create' ? 'Marks plan created' : 'Marks plan deleted'
        : proposal.state === 'failed' ? 'Marks plan needs attention'
          : proposal.kind === 'create' ? 'New Marks plan ready to review' : 'Marks plan deletion ready to review'}</strong>
      <p>{course?.courseCode} · {course?.courseName}</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
        {proposal.state === 'pending' ? 'Review Marks plan' : 'View result'}
      </button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-marks-plan-dialog" titleId="pa-marks-plan-title"
      descriptionId="pa-marks-plan-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span>
      <h2 id="pa-marks-plan-title">{proposal.kind === 'create' ? 'Create Marks plan?' : 'Delete Marks plan?'}</h2>
      <p id="pa-marks-plan-description" className="form-intro">{proposal.kind === 'create'
        ? 'This is your own Marks plan. Official TARUMT results will not change.'
        : 'This removes your projection and coursework plan for this course. Official TARUMT results stay.'}</p>
      <div className="pa-planner-change">
        <header><div><span>{course?.courseCode}</span><strong>{course?.courseName}</strong></div></header>
        {proposal.after && <dl>
          <div><dt>Credit hours</dt><dd>{proposal.after.creditHours}</dd></div>
          <div><dt>Target</dt><dd>{proposal.after.targetPercent}%</dd></div>
          <div><dt>Final exam</dt><dd>{proposal.after.finalExamWeight}% of course</dd></div>
          <div><dt>Coursework</dt><dd>{100 - proposal.after.finalExamWeight}% of course</dd></div>
          {proposal.after.components.map((component) => <div key={component.id}>
            <dt>{component.name}</dt><dd>{component.weight}% of coursework · no score yet</dd>
          </div>)}
        </dl>}
        {proposal.before && <p>{proposal.before.components.length} coursework component{proposal.before.components.length === 1 ? '' : 's'} will be removed with this plan.</p>}
      </div>
      {proposal.kind === 'delete' && ['pending', 'failed'].includes(proposal.state) && <label className="pa-planner-confirm">
        <strong>Type {required} to confirm</strong>
        <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" />
      </label>}
      {proposal.error && <p role="alert" className="pa-error">{proposal.error}</p>}
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer">
        <span>{proposal.state === 'pending' ? 'Nothing changes until you Apply.' : ''}</span>
        {proposal.state === 'applied' && <button type="button" className="secondary-button" onClick={onOpenMarks}>Open Marks</button>}
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="secondary-button"
          disabled={busy} onClick={() => void dismiss()}>Discard proposal</button>}
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="primary-button"
          disabled={busy || proposal.kind === 'delete' && confirmation !== required} onClick={() => void apply()}>
          {busy ? 'Applying…' : proposal.kind === 'create' ? 'Create Marks plan' : 'Delete Marks plan'}
        </button>}
      </footer>
    </Dialog>}
  </>;
}
