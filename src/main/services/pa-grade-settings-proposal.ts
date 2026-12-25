import { randomUUID } from 'node:crypto';
import type { GradeSettings } from '../../shared/contracts';
import type { PaGradeSettingsProposal } from '../../shared/pa';
import { gradeSettingsSchema } from '../../shared/validation';
import type { PaGradeSettingsIntent } from './pa-grade-settings-intent';

export function buildPaGradeSettingsProposal(accountId: string, chatId: string, semesterId: string,
  intent: PaGradeSettingsIntent, before: GradeSettings, now = new Date().toISOString()): PaGradeSettingsProposal {
  const after = { ...before };
  let changed = false;
  for (const field of ['priorCgpa', 'totalEarnedCredits', 'transferredCredits', 'otherUngradedCredits'] as const) {
    const value = intent[field].trim();
    if (!value) continue;
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(value)) throw new Error('Use numeric CGPA and credit values.');
    after[field] = Number(value);
    changed ||= after[field] !== before[field];
  }
  if (!changed) throw new Error('No Marks baseline setting would change.');
  const parsed = gradeSettingsSchema.safeParse(after);
  if (!parsed.success) throw new Error('Check the CGPA and credit values. Excluded credits cannot exceed earned credits.');
  return { id: randomUUID(), accountId, chatId, semesterId, createdAt: now, state: 'pending',
    before: structuredClone(before), after: parsed.data, error: null };
}
