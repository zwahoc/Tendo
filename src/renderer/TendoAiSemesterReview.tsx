import { useEffect, useState } from 'react';
import type { PaSemesterProposal } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

const countLabels: Array<{ key: keyof PaSemesterProposal['counts']; label: string }> = [
  { key: 'courses', label: 'Courses' }, { key: 'classes', label: 'Class sessions' },
  { key: 'plannerItems', label: 'Planner items' }, { key: 'gradePlans', label: 'Marks plans' },
  { key: 'attendanceRecords', label: 'Attendance punches' }, { key: 'exams', label: 'Exams' },
];

export function TendoAiSemesterReview({ accountId, initialProposal, onUpdated, onApplied }: {
  accountId: string;
  initialProposal: PaSemesterProposal;
  onUpdated: (proposal: PaSemesterProposal) => void;
  onApplied: () => void;
}) {
  const [proposal, setProposal] = useState(initialProposal);
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setProposal(initialProposal); }, [initialProposal]);

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await runApply('Closing the approved semester and creating its archive',
      () => window.tendo.applyPaSemesterProposal(accountId, proposal.id, confirmation), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
    if (result.data.state === 'applied') onApplied();
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaSemesterProposal(accountId, proposal.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setProposal(result.data); onUpdated(result.data); setOpen(false);
  }

  if (proposal.state === 'dismissed') return null;
  const required = `CLOSE ${proposal.currentLabel}`;
  return <>
    <section className="pa-revision-summary">
      <strong>{proposal.state === 'applied' ? 'Semester closed'
        : proposal.state === 'failed' ? 'Semester closure needs attention' : 'Semester closure ready to review'}</strong>
      <p>{proposal.currentLabel} becomes read-only. {proposal.nextLabel} begins empty.</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
        {proposal.state === 'pending' ? 'Review semester closure' : 'View result'}
      </button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-semester-dialog" titleId="pa-semester-review-title"
      descriptionId="pa-semester-review-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-semester-review-title">Close {proposal.currentLabel}?</h2>
      <p id="pa-semester-review-description" className="form-intro">The current academic records move to a read-only archive.
        A new, empty workspace named {proposal.nextLabel} takes their place. Profile login and device settings stay.</p>
      <div className="pa-semester-route"><div><strong>{proposal.currentLabel}</strong><span>Archive read-only</span></div>
        <div><strong>{proposal.nextLabel}</strong><span>New current semester</span></div></div>
      <dl className="pa-semester-counts">{countLabels.map(({ key, label }) => <div key={key}>
        <dt>{label}</dt><dd>{proposal.counts[key]}</dd></div>)}</dl>
      {['pending', 'failed'].includes(proposal.state) && <label className="pa-planner-confirm">
        <strong>Type {required} to confirm</strong>
        <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" />
      </label>}
      {proposal.error && <p role="alert" className="pa-error">{proposal.error}</p>}
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer">
        <span>{proposal.state === 'applied' ? 'The old semester is in your read-only archive.'
          : 'Tendo checks for new changes before closing.'}</span>
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="secondary-button"
          disabled={busy} onClick={() => void dismiss()}>Keep current semester</button>}
        {['pending', 'failed'].includes(proposal.state) && <button type="button" className="primary-button"
          disabled={busy || confirmation !== required} onClick={() => void apply()}>
          {busy ? 'Closing…' : 'Close semester'}</button>}
      </footer>
    </Dialog>}
  </>;
}
