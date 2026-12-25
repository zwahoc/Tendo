import { useEffect, useState } from 'react';
import type { NotificationPreferences, ReminderRule } from '../shared/contracts';
import type { PaNotificationBatch } from '../shared/pa';
import { Dialog } from './Dialog';
import { usePaReviewExecution } from './pa-review-execution';

const fields: Array<{ key: keyof NotificationPreferences; label: string }> = [
  { key: 'attendanceEnabled', label: 'Missing attendance' },
  { key: 'attendanceMinutesBeforeEnd', label: 'Attendance reminder times' },
  { key: 'warningEnabled', label: 'Near 80%' },
  { key: 'criticalEnabled', label: 'Below 80%' },
  { key: 'customRate', label: 'Custom rate alert' },
  { key: 'healthyEnabled', label: 'Back to healthy' },
  { key: 'examEnabled', label: 'Exam reminders' },
  { key: 'examReminders', label: 'Exam reminder times' },
  { key: 'examPublishedEnabled', label: 'Timetable released' },
  { key: 'examDetailsEnabled', label: 'Venue and seating released' },
  { key: 'examChangedEnabled', label: 'Exam details changed' },
];

function reminderText(rules: ReminderRule[]): string {
  return rules.length ? rules.map((rule) => `${rule.amount} ${rule.unit} before${rule.atTime ? ` at ${rule.atTime}` : ''}`).join(', ') : 'None';
}

function display(preferences: NotificationPreferences, key: keyof NotificationPreferences): string {
  const item = preferences[key];
  if (typeof item === 'boolean') return item ? 'On' : 'Off';
  if (key === 'attendanceMinutesBeforeEnd') {
    const minutes = item as number[];
    return minutes.length ? minutes.map((value) => value === 0 ? 'At class end' : `${value} minutes before class end`).join(', ') : 'None';
  }
  if (key === 'examReminders') return reminderText(item as ReminderRule[]);
  if (key === 'customRate') {
    const rate = preferences.customRate;
    if (!rate) return 'Off';
    return rate.mode === 'below' ? `Below ${rate.threshold}%` : `Between ${rate.minimum}% and ${rate.maximum}%`;
  }
  return 'Not set';
}

export function TendoAiNotificationReview({ accountId, initialBatch, onUpdated, onOpenSettings }: {
  accountId: string;
  initialBatch: PaNotificationBatch;
  onUpdated: (batch: PaNotificationBatch) => void;
  onOpenSettings: () => void;
}) {
  const [batch, setBatch] = useState(initialBatch);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runApply = usePaReviewExecution();
  useEffect(() => { setBatch(initialBatch); }, [initialBatch]);

  async function apply() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await runApply('Saving the approved notification settings',
      () => window.tendo.applyPaNotificationBatch(accountId, batch.id), () => setOpen(false));
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false);
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true); setError(null);
    const result = await window.tendo.dismissPaNotificationBatch(accountId, batch.id);
    setBusy(false);
    if (!result.ok) { setError(result.message); return; }
    setBatch(result.data); onUpdated(result.data); setOpen(false);
  }

  if (batch.state === 'dismissed') return null;
  const changes = fields.filter(({ key }) => JSON.stringify(batch.before[key]) !== JSON.stringify(batch.after[key]));
  return <>
    <section className="pa-revision-summary">
      <strong>{batch.state === 'applied' ? 'Notification settings saved'
        : batch.state === 'failed' ? 'Notification settings need attention' : 'Notification settings ready to review'}</strong>
      <p>{changes.length} changed setting{changes.length === 1 ? '' : 's'} for this Profile on this device.</p>
      {error && <p className="pa-review-error" role="alert">{error}</p>}
      <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
        {batch.state === 'pending' ? 'Review notification settings' : 'View result'}
      </button>
    </section>
    {open && <Dialog className="editor-dialog wide pa-notification-dialog" titleId="pa-notification-review-title"
      descriptionId="pa-notification-review-description" onClose={() => setOpen(false)} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-notification-review-title">Notification settings</h2>
      <p id="pa-notification-review-description" className="form-intro">{batch.state === 'pending'
        ? 'These changes affect alerts for this Profile on this device. Review them before saving.'
        : batch.state === 'applied' ? 'The reviewed settings are saved.'
          : batch.error ?? 'Tendo could not confirm these settings.'}</p>
      <div className="pa-planner-change"><dl>{changes.map(({ key, label }) => <div key={key}><dt>{label}</dt>
        <dd className="pa-planner-old">{display(batch.before, key)}</dd>
        <dd>{display(batch.after, key)}</dd></div>)}</dl></div>
      {error && <p role="alert" className="pa-error">{error}</p>}
      <footer className="pa-revision-footer">
        <span>{batch.state === 'pending' ? 'Nothing changes until you Apply.' : 'You can also review all alerts in General settings.'}</span>
        {batch.state === 'applied' && <button type="button" className="secondary-button" onClick={onOpenSettings}>Open settings</button>}
        {['pending', 'failed'].includes(batch.state) && <button type="button" className="secondary-button" disabled={busy} onClick={() => void dismiss()}>Discard proposal</button>}
        {['pending', 'failed'].includes(batch.state) && <button type="button" className="primary-button" disabled={busy}
          onClick={() => void apply()}>{busy ? 'Saving…' : batch.state === 'pending' ? 'Apply settings' : 'Retry Apply'}</button>}
      </footer>
    </Dialog>}
  </>;
}
