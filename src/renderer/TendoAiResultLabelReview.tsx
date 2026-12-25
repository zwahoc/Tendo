import { useEffect, useState } from 'react';
import type { PaResultLabelProposal } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

export function TendoAiResultLabelReview({ accountId, initialProposal, onUpdated, onApplied, onOpenMarks }: {
  accountId: string;
  initialProposal: PaResultLabelProposal;
  onUpdated: (proposal: PaResultLabelProposal) => void;
  onApplied: () => void;
  onOpenMarks: () => void;
}) {
  const [proposal, setProposal] = useState(initialProposal);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setProposal(initialProposal); }, [initialProposal]);

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await runApply('Saving the approved result-term label',
      () => window.tendo.applyPaResultLabelProposal(accountId, proposal.id), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
    if (result.data.state === 'applied') onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaResultLabelProposal(accountId, proposal.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
  }

  if (proposal.state === 'dismissed') return null;
  return <>
    <section className="pa-revision-summary"><strong>{proposal.state === 'applied' ? 'Result term named'
      : proposal.state === 'failed' ? 'Result label needs attention' : 'Result label ready to review'}</strong>
      <p>Session {proposal.session} · {proposal.after || 'Remove custom name'}</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
        {proposal.state === 'pending' ? 'Review result label' : 'View result'}</button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-result-label-dialog" titleId="pa-result-label-title"
      descriptionId="pa-result-label-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-result-label-title">Name result term?</h2>
      <p id="pa-result-label-description" className="form-intro">This changes your own label for session {proposal.session}. Official marks and GPA stay unchanged.</p>
      <div className="pa-planner-change"><dl><div><dt>Previous</dt><dd>{proposal.before || `Session ${proposal.session}`}</dd></div>
        <div><dt>New label</dt><dd>{proposal.after || `Session ${proposal.session}`}</dd></div></dl></div>
      {proposal.error && <p role="alert" className="pa-error">{proposal.error}</p>}
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer"><span>{proposal.state === 'pending' ? 'Nothing changes until you Apply.' : ''}</span>
        {proposal.state === 'applied' && <button type="button" className="secondary-button" onClick={onOpenMarks}>Open Marks</button>}
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void dismiss()}>Discard proposal</button>}
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="primary-button" disabled={busy}
          onClick={() => void apply()}>{busy ? 'Saving…' : 'Apply label'}</button>}
      </footer>
    </Dialog>}
  </>;
}
