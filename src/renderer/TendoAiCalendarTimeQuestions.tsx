import { useEffect, useState } from 'react';
import type { PaCalendarDraftQuestion, PaCalendarProposal, PaCalendarTimeQuestion } from '../shared/pa';

function when(value: string): string {
  return `${new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short',
    timeZone: 'Asia/Kuala_Lumpur' })} MYT`;
}

/** Only unresolved conflict questions remain here. Creation/movement belongs to chat reviews. */
export function TendoAiCalendarTimeQuestions({ accountId, chatId, question, revisionQuestion,
  disabled = false, onCalendarPrepared, onRevisionTimeAnswered, onWorking }: {
  accountId: string; chatId: string; question?: PaCalendarDraftQuestion | null;
  revisionQuestion?: PaCalendarTimeQuestion | null; disabled?: boolean;
  onCalendarPrepared?: (proposal: PaCalendarProposal) => Promise<void>;
  onRevisionTimeAnswered?: () => Promise<void>;
  onWorking?: (working: boolean) => void;
}) {
  const [draftQuestion, setDraftQuestion] = useState(question ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraftQuestion(question ?? null); setError(null); }, [question]);

  async function answer(event: PaCalendarTimeQuestion, decision: 'busy' | 'reminder', calendar: boolean) {
    if (busy || disabled) return;
    setBusy(true); setError(null); onWorking?.(true);
    try {
      const saved = await window.tendo.answerPaCalendarTime(accountId, event, decision);
      if (!saved.ok) { setError(saved.message); return; }
      if (calendar && draftQuestion) {
        const prepared = await window.tendo.proposePaCalendarAction(accountId, chatId, draftQuestion.draft);
        if (!prepared.ok) { setError(prepared.message); return; }
        if (prepared.data.kind === 'time_clarification') setDraftQuestion(prepared.data);
        else { setDraftQuestion(null); await onCalendarPrepared?.(prepared.data); }
      } else await onRevisionTimeAnswered?.();
    } catch { setError('Could not continue this request. Try again.'); }
    finally { setBusy(false); onWorking?.(false); }
  }

  if (!draftQuestion && !revisionQuestion && !error) return null;
  const controls = (event: PaCalendarTimeQuestion, calendar: boolean) => <div className="pa-time-clarification">
    <span><strong>{event.summary}</strong><small>{when(event.startsAt)} – {when(event.endsAt)}</small></span>
    <div>
      <button type="button" disabled={busy || disabled} onClick={() => void answer(event, 'busy', calendar)}>This takes up time</button>
      <button type="button" disabled={busy || disabled} onClick={() => void answer(event, 'reminder', calendar)}>Just a reminder</button>
    </div>
  </div>;
  return <section className="pa-actions" aria-label="Calendar time clarification">
    {draftQuestion && <article className="pa-proposal"><strong>Before changing your Calendar</strong>
      <p>Does this entry take up your time?</p>{controls(draftQuestion.event, true)}</article>}
    {revisionQuestion && <article className="pa-proposal"><strong>One detail before the study plan</strong>
      <p>Does this Calendar entry take up your time?</p>{controls(revisionQuestion, false)}</article>}
    {error && <p role="alert" className="pa-error">{error}</p>}
  </section>;
}
