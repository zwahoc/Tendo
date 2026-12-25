import type { ReminderRule } from '../shared/contracts';

export function ReminderRuleEditor({ rules, onChange, beforeLabel = 'before the deadline', allowDayTime = true, max = 8 }: {
  rules: ReminderRule[];
  onChange: (rules: ReminderRule[]) => void;
  beforeLabel?: string;
  allowDayTime?: boolean;
  max?: number;
}) {
  function update(id: string, change: Partial<ReminderRule>) {
    onChange(rules.map((rule) => rule.id === id ? { ...rule, ...change } : rule));
  }

  return <div className="reminder-rules">
    {rules.map((rule) => <div className="reminder-rule" key={rule.id}>
      <svg className="reminder-rule-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
      <label className="visually-hidden" htmlFor={`reminder-amount-${rule.id}`}>Number before {beforeLabel}</label>
      <input id={`reminder-amount-${rule.id}`} type="number" min="0" max="365" value={rule.amount} onChange={(event) => update(rule.id, { amount: Math.max(0, Number(event.target.value)) })} />
      <label className="visually-hidden" htmlFor={`reminder-unit-${rule.id}`}>Reminder unit</label>
      <select id={`reminder-unit-${rule.id}`} value={rule.unit} onChange={(event) => { const unit = event.target.value as ReminderRule['unit']; update(rule.id, { unit, atTime: unit === 'days' || unit === 'weeks' ? '09:00' : null }); }}>
        <option value="minutes">minutes</option><option value="hours">hours</option>
        <option value="days">days</option><option value="weeks">weeks</option>
      </select>
      <span>{beforeLabel}</span>
      {allowDayTime && (rule.unit === 'days' || rule.unit === 'weeks') && <>
        <span>at</span>
        <label className="visually-hidden" htmlFor={`reminder-time-${rule.id}`}>Reminder time</label>
        <input id={`reminder-time-${rule.id}`} type="time" value={rule.atTime ?? '09:00'} onChange={(event) => update(rule.id, { atTime: event.target.value })} />
      </>}
      <button type="button" className="reminder-rule-remove" aria-label={`Remove reminder ${rule.amount} ${rule.unit} ${beforeLabel}`} onClick={() => onChange(rules.filter((candidate) => candidate.id !== rule.id))}>×</button>
    </div>)}
    {rules.length === 0 && <p className="reminder-rule-empty">No reminders set.</p>}
    {rules.length < max && <button className="reminder-add" type="button" onClick={() => onChange([...rules, { id: crypto.randomUUID(), amount: 1, unit: 'days', atTime: '09:00' }])}>+ Add notification</button>}
  </div>;
}
