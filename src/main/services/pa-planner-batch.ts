import { randomUUID } from 'node:crypto';
import type { PlannerItem } from '../../shared/contracts';
import type { PaPlannerBatch } from '../../shared/pa';
import { plannerItemSchema, reminderRuleSchema } from '../../shared/validation';
import type { PaPlannerField, PaPlannerIntent } from './pa-planner-intent';

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00+08:00`);
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed);
  return Number.isFinite(parsed.valueOf()) && parts === value;
}

function updateField(item: PlannerItem, field: PaPlannerField, value: string, now: string): PlannerItem {
  switch (field) {
    case 'type': return { ...item, type: value as PlannerItem['type'] };
    case 'title': return { ...item, title: value.trim() };
    case 'courseCode': return { ...item, courseCode: value.trim().toUpperCase() || null };
    case 'dueDate': return { ...item, dueDate: value.trim() };
    case 'dueTime': return { ...item, dueTime: value.trim() || null };
    case 'studyDurationMinutes': {
      if (item.type !== 'study_session' || !/^\d+$/.test(value.trim())) {
        throw new Error('Only a Revision Session can change its duration.');
      }
      const minutes = Number(value.trim());
      if (!Number.isInteger(minutes) || minutes < 15 || minutes > 240) {
        throw new Error('A Revision Session must last between 15 and 240 minutes.');
      }
      return { ...item, studyDurationMinutes: minutes };
    }
    case 'priority': return { ...item, priority: value as PlannerItem['priority'] };
    case 'status': return { ...item, status: value as PlannerItem['status'] };
    case 'notes': return { ...item, notes: value.trim() };
    case 'appendNote': return { ...item, notes: item.notes.trim()
      ? `${item.notes.trim()}\n\n${value.trim()}` : value.trim() };
    case 'link': return { ...item, link: value.trim() || null };
    case 'submissionUrl': return { ...item, submissionUrl: value.trim() || null };
    case 'notificationText': return { ...item, notificationText: value.trim() || null };
    case 'remindersEnabled': {
      if (value !== 'true' && value !== 'false') throw new Error('Reminder setting must be true or false.');
      return { ...item, remindersEnabled: value === 'true' };
    }
    case 'reminders': {
      let parsed: unknown;
      try { parsed = JSON.parse(value); } catch { throw new Error('Reminders need a complete rule list.'); }
      const rules = reminderRuleSchema.array().max(12).safeParse(parsed);
      if (!rules.success) throw new Error('Check the proposed reminder amounts, units, and times.');
      if (new Set(rules.data.map((rule) => rule.id)).size !== rules.data.length) {
        throw new Error('Each reminder needs its own ID.');
      }
      if (rules.data.some((rule) => rule.unit === 'days' || rule.unit === 'weeks'
        ? rule.atTime === null : rule.atTime !== null)) {
        throw new Error('Day and week reminders need a clock time; minute and hour reminders do not.');
      }
      return { ...item, reminders: rules.data };
    }
    case 'removeAttachment': {
      const reference = item.attachmentReferences?.find((candidate) => candidate.id === value.trim());
      if (!reference) throw new Error('Choose an attachment that belongs to this Planner item.');
      return { ...item,
        attachmentPaths: item.attachmentPaths.filter((path) => path !== reference.path),
        attachmentReferences: item.attachmentReferences?.filter((candidate) => candidate.id !== reference.id) };
    }
    case 'pinned': {
      if (value !== 'true' && value !== 'false') throw new Error('Pin must be true or false.');
      return { ...item, pinnedAt: value === 'true' ? now : null };
    }
  }
}

export function buildPaPlannerBatch(accountId: string, chatId: string, semesterId: string, prompt: string,
  intent: PaPlannerIntent, planner: PlannerItem[], now = new Date().toISOString()): PaPlannerBatch {
  if (intent.actions.length === 0) throw new Error('No Planner changes were proposed.');
  const usedTargets = new Set<string>();
  const items = intent.actions.map((action) => {
    if (action.kind === 'create' && action.targetId !== '') throw new Error('A new Planner item cannot reuse an existing target ID.');
    const before = action.kind === 'create' ? null : planner.find((item) => item.id === action.targetId) ?? null;
    if (action.kind !== 'create' && (!before || usedTargets.has(action.targetId))) {
      throw new Error('Choose one existing Planner item for each change.');
    }
    if (before) usedTargets.add(before.id);
    if (action.kind === 'delete') {
      if (action.fields.length !== 0 || planner.some((item) => item.revisionForPlannerItemId === before!.id)) {
        throw new Error('A linked Final Exam must keep its Revision Sessions. Remove those first.');
      }
      return { id: randomUUID(), kind: 'remove' as const, before, after: null,
        evictedPin: null, selected: true, state: 'pending' as const, error: null };
    }
    if (action.fields.length === 0 || new Set(action.fields.map((field) => field.field)).size !== action.fields.length) {
      throw new Error('The requested Planner change needs clear, non-duplicate fields.');
    }
    const base: PlannerItem = before ?? { id: randomUUID(), accountId, type: 'special', title: '', courseCode: null,
      dueDate: '', dueTime: null, priority: 'none', status: 'planned', notes: '', link: null,
      submissionUrl: null, attachmentPaths: [], pinnedAt: null, createdAt: now, updatedAt: now };
    if (before?.officialExamLink && action.fields.some(({ field }) => ['title', 'dueDate', 'dueTime', 'type', 'courseCode'].includes(field))) {
      throw new Error('Official exam details are read-only. Edit personal fields instead.');
    }
    if (before?.type === 'study_session' && action.fields.some(({ field }) => field === 'type')) {
      throw new Error('A linked Revision Session cannot change its item type.');
    }
    let after = action.fields.reduce((item, change) => updateField(item, change.field, change.value, now), base);
    if (action.kind === 'create' && after.type === 'study_session') throw new Error('Use a Final Exam revision plan to create linked sessions.');
    if (!validDate(after.dueDate) || (after.dueTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(after.dueTime))) {
      throw new Error('Choose a real Planner date and time in Malaysia time.');
    }
    if (after.pinnedAt && ['submitted', 'graded'].includes(after.status)) after = { ...after, pinnedAt: null };
    const valid = plannerItemSchema.safeParse({ ...after, updatedAt: now });
    if (!valid.success) throw new Error('The Planner fields need another detail before they can be reviewed.');
    const otherPins = planner.filter((item) => item.id !== before?.id && Boolean(item.pinnedAt)
      && ['planned', 'started'].includes(item.status)).sort((a, b) => (a.pinnedAt ?? '').localeCompare(b.pinnedAt ?? ''));
    const evicted = valid.data.pinnedAt && !before?.pinnedAt && otherPins.length >= 3 ? otherPins[0] : null;
    return { id: randomUUID(), kind: 'save' as const, before, after: valid.data,
      evictedPin: evicted ? { id: evicted.id, title: evicted.title, updatedAt: evicted.updatedAt } : null,
      selected: true, state: 'pending' as const, error: null };
  });
  if (items.filter((item) => item.kind === 'save' && item.after?.pinnedAt && !item.before?.pinnedAt).length > 1) {
    throw new Error('Pin one Planner item at a time so the Deadline Desk change can be reviewed exactly.');
  }
  return { id: randomUUID(), accountId, chatId, semesterId, prompt, createdAt: now, state: 'pending', items };
}
