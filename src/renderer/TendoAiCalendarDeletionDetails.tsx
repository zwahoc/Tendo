import { PA_CALENDAR_DELETE_SCOPE_LABELS, type PaCalendarProposal } from '../shared/pa';

export function TendoAiCalendarDeletionDetails({ proposal, formatWhen }: {
  proposal: PaCalendarProposal; formatWhen: (value: string) => string;
}) {
  const deletion = proposal.deletion;
  if (!deletion) return null;
  return <>
    <div><dt>Deletion scope</dt><dd>{PA_CALENDAR_DELETE_SCOPE_LABELS[deletion.scope]}</dd></div>
    {deletion.scope === 'following' && <div><dt>Starting occurrence</dt><dd>{formatWhen(deletion.originalStartsAt)}.
      The cutoff uses its original position, even if it was moved.</dd></div>}
    <div><dt>Guest updates</dt><dd>{deletion.guestCount > 0
      ? deletion.sendUpdates === 'all' ? 'Ask Google to notify invited guests' : 'Request no guest update emails'
      : 'No invited guests were found'}</dd></div>
    {deletion.guestCount > 0 && <div><dt>Notification notice</dt><dd>Google controls notification delivery; no guest updates requested is not a guarantee of no email.</dd></div>}
    {!deletion.organizerIsSelf && <div><dt>Meeting copy</dt><dd>Remove your copy from this calendar, not the organizer’s meeting.</dd></div>}
    {deletion.exceptions.length > 0 && <div><dt>Moved future occurrences</dt><dd>{deletion.exceptions.length} included;
      {` ${deletion.exceptions.filter((item) => item.applied).length} confirmed removed`}</dd></div>}
    {deletion.parentApplied && proposal.state !== 'applied' && <div><dt>Partial result</dt><dd>The series change is confirmed.
      Remaining occurrences must be verified before Planner removal.</dd></div>}
    {deletion.outcome === 'already_absent' && <div><dt>Result</dt><dd>Google confirmed the target was already absent. No new deletion by Tendo was needed.</dd></div>}
    {deletion.outcome === 'verified_after_attempt' && <div><dt>Result</dt><dd>The deletion effect was verified in Google after an unconfirmed attempt.</dd></div>}
  </>;
}
