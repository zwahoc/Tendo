import { randomUUID } from 'node:crypto';
import type { NotificationPreferences } from '../../shared/contracts';
import type { PaNotificationBatch } from '../../shared/pa';
import { notificationPreferencesSchema } from '../../shared/validation';
import type { PaNotificationIntent } from './pa-notification-intent';

export function buildPaNotificationBatch(accountId: string, chatId: string, prompt: string,
  intent: PaNotificationIntent, before: NotificationPreferences, now = new Date().toISOString()): PaNotificationBatch {
  if (!intent.actions.length) throw new Error('No notification settings were proposed.');
  const changed = new Set<string>();
  const draft: Record<string, unknown> = { ...structuredClone(before) };
  for (const action of intent.actions) {
    if (changed.has(action.field)) throw new Error('One notification setting cannot have two proposed values.');
    changed.add(action.field);
    try { draft[action.field] = JSON.parse(action.jsonValue) as unknown; }
    catch { throw new Error('One notification value needs a clearer format.'); }
  }
  const parsed = notificationPreferencesSchema.safeParse(draft);
  if (!parsed.success) throw new Error('Check the reminder times, percentages, and switches before reviewing.');
  const after = parsed.data;
  if (new Set(after.attendanceMinutesBeforeEnd).size !== after.attendanceMinutesBeforeEnd.length) {
    throw new Error('A missing-attendance reminder time appears twice.');
  }
  if (new Set(after.examReminders.map((rule) => rule.id)).size !== after.examReminders.length) {
    throw new Error('Exam reminder rules need different IDs.');
  }
  if (after.examReminders.some((rule) => (rule.unit === 'days' || rule.unit === 'weeks')
    ? rule.atTime === null : rule.atTime !== null)) {
    throw new Error('Day and week reminders need a clock time; minute and hour reminders do not.');
  }
  if (JSON.stringify(after) === JSON.stringify(before)) throw new Error('Those notification settings already match your request.');
  return { id: randomUUID(), accountId, chatId, prompt, createdAt: now,
    state: 'pending', before: structuredClone(before), after, error: null };
}
