import { useEffect, useState } from 'react';
import type { GradeSettings } from '../shared/contracts';
import type { PaGradeSettingsProposal } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

const fields: Array<{ key: keyof GradeSettings; label: string }> = [
  { key: 'priorCgpa', label: 'Prior CGPA' },
  { key: 'totalEarnedCredits', label: 'Total earned credits' },
  { key: 'transferredCredits', label: 'Transferred credits' },
  { key: 'otherUngradedCredits', label: 'Other ungraded credits' },
];

export function TendoAiGradeSettingsReview({ accountId, initialProposal, onUpdated, onApplied, onOpenMarks }: {
  accountId: string;
  initialProposal: PaGradeSettingsProposal;
  onUpdated: (proposal: PaGradeSettingsProposal) => void;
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
    const result = await runApply('Saving the approved CGPA baseline',
      () => window.tendo.applyPaGradeSettingsProposal(accountId, proposal.id), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
    if (result.data.state === 'applied') onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaGradeSettingsProposal(accountId, proposal.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
  }

  if (proposal.state === 'dismissed') return null;
  const changed = fields.filter((field) => proposal.before[field.key] !== proposal.after[field.key]);
  return <>
    <section className="pa-revision-summary"><strong>{proposal.state === 'applied' ? 'Marks baseline saved'
      : proposal.state === 'failed' ? 'Marks baseline needs attention' : 'Marks baseline ready to review'}</strong>
      <p>{changed.length} setting{changed.length === 1 ? '' : 's'} {proposal.state === 'applied' ? 'saved' : 'ready for review'}.</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>{proposal.state === 'pending' ? 'Review baseline' : 'View result'}</button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-grade-settings-dialog" titleId="pa-grade-settings-title"
      descriptionId="pa-grade-settings-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-grade-settings-title">Review Marks baseline</h2>
      <p id="pa-grade-settings-description" className="form-intro">These values affect your private grade projection. TARUMT results are read-only.</p>
      <div className="pa-planner-change"><dl>{changed.map((field) => <div key={field.key}><dt>{field.label}</dt>
        <dd className="pa-planner-old">{proposal.before[field.key]}</dd><dd>{proposal.after[field.key]}</dd></div>)}</dl></div>
      {proposal.error && <p role="alert" className="pa-error">{proposal.error}</p>}
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer"><span>{proposal.state === 'pending' ? 'Nothing changes until you Apply.' : ''}</span>
        {proposal.state === 'applied' && <button type="button" className="secondary-button" onClick={onOpenMarks}>Open Marks</button>}
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void dismiss()}>Discard proposal</button>}
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="primary-button" disabled={busy}
          onClick={() => void apply()}>{busy ? 'Saving…' : 'Apply baseline'}</button>}
      </footer>
    </Dialog>}
  </>;
}
