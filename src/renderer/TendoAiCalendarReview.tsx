import { useEffect, useState } from 'react';
import type { PaCalendarProposal } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';
import { TendoAiCalendarDeletionDetails } from './TendoAiCalendarDeletionDetails';

export function calendarWhen(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${new Date(`${value}T12:00:00+08:00`)
    .toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' })} · all day`;
  return `${new Date(value).toLocaleString(undefined, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur',
  })} MYT`;
}

export function TendoAiCalendarReview({ accountId, initialProposal, onUpdated, onApplyFailed }: {
  accountId: string;
  initialProposal: PaCalendarProposal;
  onUpdated: (proposal: PaCalendarProposal) => void;
  onApplyFailed?: () => void;
}) {
  const [proposal, setProposal] = useState(initialProposal);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setProposal(initialProposal); }, [initialProposal]);
  if (proposal.state === 'dismissed') return null;

  async function decide(apply: boolean) {
    if (busy) return;
    setBusy(true); setError(null);
    const result = apply
      ? await runApply(`Updating Google Calendar: ${proposal.title}`,
        () => window.tendo.applyPaCalendarProposal(accountId, proposal.id), () => setOpen(false))
      : await window.tendo.dismissPaCalendarProposal(accountId, proposal.id);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      if (apply) {
        const stored = await window.tendo.listPaCalendarProposals?.(accountId, proposal.chatId).catch(() => null);
        const latest = stored?.ok ? stored.data.find((item) => item.id === proposal.id) : null;
        if (latest) { setProposal(latest); onUpdated(latest); }
        onApplyFailed?.(); setOpen(false);
      }
      return;
    }
    setProposal(result.data); onUpdated(result.data);
    if (apply) void window.tendo.refreshPaGoogleEvents(accountId);
    setOpen(false);
  }

  return <>
    <section className="pa-revision-summary">
      <strong>{proposal.state === 'applied' ? 'Calendar change saved'
        : error || proposal.lastApplyError ? 'Calendar change needs attention' : 'Calendar change ready to review'}</strong>
      <p>{proposal.title} · {calendarWhen(proposal.startsAt)}</p>
      {(error || proposal.lastApplyError) && proposal.state !== 'applied'
        && <p className="pa-review-error" role="alert">{error || proposal.lastApplyError}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
        {proposal.state === 'applied' ? 'View result' : 'Review Calendar change'}
      </button>
    </section>
    {open && <Dialog className="editor-dialog pa-calendar-review-dialog" titleId={`pa-calendar-title-${proposal.id}`}
      descriptionId={`pa-calendar-description-${proposal.id}`} onClose={() => setOpen(false)}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span>
      <h2 id={`pa-calendar-title-${proposal.id}`}>Review Calendar {proposal.kind === 'move' ? 'move' : proposal.kind === 'delete' ? 'deletion' : 'creation'}</h2>
      <p id={`pa-calendar-description-${proposal.id}`} className="form-intro">Nothing changes in Google Calendar until you Apply.</p>
      <dl className="pa-combined-details">
        <div><dt>Event</dt><dd>{proposal.title}</dd></div>
        <div><dt>Calendar</dt><dd>{proposal.deletion?.calendarName ?? proposal.calendarId}</dd></div>
        {proposal.kind === 'move' && proposal.previousStartsAt && <div><dt>Current</dt><dd>{calendarWhen(proposal.previousStartsAt)} – {proposal.previousEndsAt ? calendarWhen(proposal.previousEndsAt) : ''}</dd></div>}
        <div><dt>{proposal.kind === 'delete' ? 'Selected event' : 'Proposed'}</dt><dd>{calendarWhen(proposal.startsAt)} – {calendarWhen(proposal.endsAt)}</dd></div>
        {proposal.kind === 'delete' && <TendoAiCalendarDeletionDetails proposal={proposal} formatWhen={calendarWhen} />}
      </dl>
      {error && <p role="alert" className="pa-error">{error}</p>}
      {proposal.state === 'pending' && <footer className="pa-revision-footer">
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => proposal.deletion?.attemptedAt ? setOpen(false) : void decide(false)}>
          {proposal.deletion?.attemptedAt ? 'Not now' : 'Keep current'}</button>
        <button type="button" className="primary-button" disabled={busy} onClick={() => void decide(true)}>
          {busy ? 'Applying…' : proposal.kind === 'delete' ? proposal.deletion?.attemptedAt ? 'Retry deletion' : 'Apply deletion' : 'Apply Calendar change'}
        </button>
      </footer>}
    </Dialog>}
  </>;
}
