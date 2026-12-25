import { useEffect, useState } from 'react';
import type { NotificationPreferences, ReminderRule } from '../shared/contracts';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../shared/reminder-preferences';
import { Dialog } from './Dialog';
import { ReminderRuleEditor } from './ReminderRuleEditor';
import { useToast } from './ToastProvider';

function SwitchRow({ title, description, checked, onChange }: { title: string; description?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="notification-switch-row"><span><strong>{title}</strong>{description && <small>{description}</small>}</span><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /></label>;
}

export function NotificationSettingsPanel({ accountId, demo = false, section = 'all', onSaved }: { accountId: string; demo?: boolean; section?: 'all' | 'attendance' | 'exam'; onSaved?: () => void }) {
  const [preferences, setPreferences] = useState<NotificationPreferences>(() => structuredClone(DEFAULT_NOTIFICATION_PREFERENCES));
  const [loading, setLoading] = useState(!demo);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showToast = useToast();

  useEffect(() => {
    if (demo) return;
    let active = true;
    void window.tendo.getNotificationPreferences(accountId).then((result) => {
      if (!active) return;
      if (result.ok) setPreferences(result.data);
      else setError(result.message);
      setLoading(false);
    });
    return () => { active = false; };
  }, [accountId, demo]);

  function update(change: Partial<NotificationPreferences>) { setPreferences((current) => ({ ...current, ...change })); }

  async function save() {
    setError(null);
    if (demo) { showToast({ message: 'Demo alert settings saved for this preview.', kind: 'success' }); onSaved?.(); return; }
    setSaving(true);
    const result = await window.tendo.saveNotificationPreferences(accountId, preferences);
    setSaving(false);
    if (!result.ok) { setError(result.message); return; }
    setPreferences(result.data);
    showToast({ message: 'Notification settings saved.', kind: 'success' });
    onSaved?.();
  }

  if (loading) return <p className="notification-settings-loading">Reading notification settings…</p>;
  return <div className="notification-settings-panel">
    {(section === 'all' || section === 'attendance') && <section className="notification-settings-group">
      <span className="eyebrow">Attendance alerts</span>
      <SwitchRow title="Missing attendance" description="Remind me while the class is still in progress." checked={preferences.attendanceEnabled} onChange={(value) => update({ attendanceEnabled: value })} />
      {preferences.attendanceEnabled && <div className="attendance-reminder-controls">
        {preferences.attendanceMinutesBeforeEnd.map((minutes, index) => <div className="attendance-reminder-row" key={index}>
          <span>Remind me</span>
          {minutes === 0 ? <strong>at class end</strong> : <><input aria-label={`Minutes before class end, reminder ${index + 1}`} type="number" min="1" max="180" value={minutes} onChange={(event) => update({ attendanceMinutesBeforeEnd: preferences.attendanceMinutesBeforeEnd.map((value, position) => position === index ? Number(event.target.value) : value) })} /><span>minutes before class ends</span></>}
          <button type="button" aria-label={`Remove attendance reminder ${index + 1}`} onClick={() => update({ attendanceMinutesBeforeEnd: preferences.attendanceMinutesBeforeEnd.filter((_, position) => position !== index) })}>×</button>
        </div>)}
        {preferences.attendanceMinutesBeforeEnd.length < 8 && <div className="attendance-reminder-add"><button type="button" onClick={() => update({ attendanceMinutesBeforeEnd: [...preferences.attendanceMinutesBeforeEnd, 10] })}>+ Add reminder</button><button type="button" disabled={preferences.attendanceMinutesBeforeEnd.includes(0)} onClick={() => update({ attendanceMinutesBeforeEnd: [...preferences.attendanceMinutesBeforeEnd, 0] })}>+ At class end</button></div>}
      </div>}
      <SwitchRow title="Near the 80% line" description="One alert when a course enters 80–85%." checked={preferences.warningEnabled} onChange={(value) => update({ warningEnabled: value })} />
      <SwitchRow title="Below 80%" description="One alert when a course drops below 80%." checked={preferences.criticalEnabled} onChange={(value) => update({ criticalEnabled: value })} />
      <div className="custom-rate-rule">
        <label><span>Custom rate alert</span><select aria-label="Custom rate condition" value={preferences.customRate?.mode ?? 'off'} onChange={(event) => update({ customRate: event.target.value === 'below' ? { mode: 'below', threshold: 75 } : event.target.value === 'between' ? { mode: 'between', minimum: 70, maximum: 75 } : null })}><option value="off">Off</option><option value="below">Below</option><option value="between">Between</option></select></label>
        {preferences.customRate?.mode === 'below' && <label><span>Percent</span><input aria-label="Below percentage" type="number" min="0" max="100" value={preferences.customRate.threshold} onChange={(event) => update({ customRate: { mode: 'below', threshold: Number(event.target.value) } })} /></label>}
        {preferences.customRate?.mode === 'between' && <><label><span>From %</span><input aria-label="Range minimum percentage" type="number" min="0" max="100" value={preferences.customRate.minimum} onChange={(event) => update({ customRate: { mode: 'between', minimum: Number(event.target.value), maximum: preferences.customRate?.mode === 'between' ? preferences.customRate.maximum : 75 } })} /></label><label><span>To %</span><input aria-label="Range maximum percentage" type="number" min="0" max="100" value={preferences.customRate.maximum} onChange={(event) => update({ customRate: { mode: 'between', minimum: preferences.customRate?.mode === 'between' ? preferences.customRate.minimum : 70, maximum: Number(event.target.value) } })} /></label></>}
      </div>
      <SwitchRow title="Back to healthy" description="Notify once when a course returns above 85%." checked={preferences.healthyEnabled} onChange={(value) => update({ healthyEnabled: value })} />
    </section>}
    {(section === 'all' || section === 'exam') && <section className="notification-settings-group">
      <span className="eyebrow">Official exams</span>
      <SwitchRow title="Exam reminders" checked={preferences.examEnabled} onChange={(value) => update({ examEnabled: value })} />
      {preferences.examEnabled && <ReminderRuleEditor rules={preferences.examReminders} onChange={(rules: ReminderRule[]) => update({ examReminders: rules })} beforeLabel="before the exam" />}
      <SwitchRow title="Timetable released" checked={preferences.examPublishedEnabled} onChange={(value) => update({ examPublishedEnabled: value })} />
      <SwitchRow title="Venue, seating, or Index No released" checked={preferences.examDetailsEnabled} onChange={(value) => update({ examDetailsEnabled: value })} />
      <SwitchRow title="Exam details changed" description="Date, time, venue, Index No, or seating range." checked={preferences.examChangedEnabled} onChange={(value) => update({ examChangedEnabled: value })} />
    </section>}
    {error && <div className="inline-error" role="alert">{error}</div>}
    <button className="primary-button" type="button" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save notification settings'}</button>
  </div>;
}

export function NotificationSettingsDialog({ accountId, demo, section, onClose }: { accountId: string; demo?: boolean; section?: 'all' | 'attendance' | 'exam'; onClose: () => void }) {
  return <Dialog as="section" className="editor-dialog wide notification-settings-dialog" titleId="notification-settings-title" initialFocusSelector=".dialog-close" onClose={onClose}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close">×</button>
    <span className="eyebrow">Tendo alerts</span><h2 id="notification-settings-title">Notification settings</h2>
    <p className="form-intro">Choose alerts for this Profile on this device.</p>
    <NotificationSettingsPanel accountId={accountId} demo={demo} section={section} onSaved={onClose} />
  </Dialog>;
}
