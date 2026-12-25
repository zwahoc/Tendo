import { useEffect, useState } from 'react';
import type { PaFollowUpProposal } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

function trigger(proposal: PaFollowUpProposal): string {
  const followUp = proposal.followUp;
  if (followUp.condition === 'time' && followUp.dueAt) return new Date(followUp.dueAt).toLocaleString(undefined,
    { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' });
  const detail = followUp.condition === 'exam_venue' ? 'venue'
    : followUp.condition === 'exam_seating' ? 'seating range' : 'Index No';
  return `When TARUMT releases the ${detail} for ${followUp.courseCode}`;
}

export function TendoAiFollowUpReview({ accountId, initialProposal, onUpdated, onApplied }: {
  accountId: string;
  initialProposal: PaFollowUpProposal;
  onUpdated: (proposal: PaFollowUpProposal) => void;
  onApplied: () => void;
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
    const result = await runApply(`Saving follow-up: ${proposal.followUp.text}`,
      () => window.tendo.applyPaFollowUpProposal(accountId, proposal.id), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false); onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaFollowUpProposal(accountId, proposal.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
  }

  if (proposal.state === 'dismissed') return null;
  return <>
    <section className="pa-revision-summary">
      <strong>{proposal.state === 'applied' ? 'Follow-up saved' : 'Follow-up ready to review'}</strong>
      <p>{proposal.followUp.text}</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
        {proposal.state === 'pending' ? 'Review follow-up' : 'View follow-up'}</button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-followup-dialog" titleId="pa-followup-title"
      descriptionId="pa-followup-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-followup-title">Remember this follow-up?</h2>
      <p id="pa-followup-description" className="form-intro">Tendo will put it in the PA inbox and send a desktop notification when it is due.</p>
      <div className="pa-planner-change"><header><div><span>Follow-up</span><strong>{proposal.followUp.text}</strong></div></header>
        <dl><div><dt>When</dt><dd>{trigger(proposal)}</dd></div></dl></div>
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer">
        <span>{proposal.state === 'pending' ? 'Nothing is scheduled until you Apply.' : 'Saved for this Profile.'}</span>
        {proposal.state === 'pending' && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void dismiss()}>Discard</button>}
        {proposal.state === 'pending' && <button type="button" className="primary-button" disabled={busy}
          onClick={() => void apply()}>{busy ? 'Saving…' : 'Save follow-up'}</button>}
      </footer>
    </Dialog>}
  </>;
}
