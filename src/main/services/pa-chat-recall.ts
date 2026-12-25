import type { DatabaseService } from '../persistence/database';
import type { PaActionKind, PaActionRef, PaMessage } from '../../shared/pa';
import { PA_CALENDAR_DELETE_SCOPE_LABELS } from '../../shared/pa';

export interface PaVerifiedChatAction {
  kind: PaActionKind;
  state: string;
  summary: string;
  details?: Record<string, unknown>;
}

function fieldChanges(before: Record<string, unknown> | null, after: Record<string, unknown> | null,
  fields: string[]): Array<{ field: string; before: unknown; after: unknown }> {
  return fields.flatMap((field) => {
    const oldValue = before?.[field] ?? null;
    const newValue = after?.[field] ?? null;
    return JSON.stringify(oldValue) === JSON.stringify(newValue) ? []
      : [{ field, before: oldValue, after: newValue }];
  });
}

export interface PaChatActionHistory {
  request: string;
  actions: PaVerifiedChatAction[];
}

export interface PaChatRecall {
  chatActions: PaChatActionHistory[];
  relevantPastRequests: string[];
}

export function getPaVerifiedChatAction(database: DatabaseService, accountId: string, ref: PaActionRef): PaVerifiedChatAction | null {
  if (ref.kind === 'schedulePlan') {
    const plan = database.getPaSchedulePlan(accountId, ref.id);
    if (!plan) return null;
    const plannerSaved = plan.sessions.filter((item) => item.plannerState === 'applied').length;
    const googleSaved = plan.jobs.filter((item) => item.state === 'applied').length;
    const state = plan.supersededBy ? 'superseded' : plan.state === 'paused'
      ? plannerSaved || googleSaved ? 'partial' : 'failed'
        : plan.state === 'dismissed' && plan.approvedAt && (plannerSaved || googleSaved) ? 'partial' : plan.state;
    const googleTotal = plan.jobs.filter((job) => job.state !== 'skipped').length;
    return { kind: ref.kind, state, summary: `${plan.intent.title}: ${plannerSaved} Planner sessions and ${googleSaved}/${googleTotal} Google ${plan.intent.mode === 'recurring' ? 'series' : 'events'} confirmed; plan ${plan.state}.${plan.error ? ` ${plan.error}` : ''}`,
      details: { planId: plan.id, mode: plan.intent.mode, startDate: plan.intent.startDate, endDate: plan.intent.endDate,
        totalSessions: plan.sessions.filter((item) => item.selected).length, plannerSaved, googleSaved, error: plan.error } };
  }
  if (ref.kind === 'plannerBatch') {
    const batch = database.getPaPlannerBatch(accountId, ref.id);
    if (!batch) return null;
    if (batch.state === 'dismissed') {
      const titles = [...new Set(batch.items.map((item) => item.before?.title ?? item.after?.title)
        .filter((title): title is string => Boolean(title)))].slice(0, 3).join(', ');
      return { kind: ref.kind, state: batch.supersededBy ? 'superseded' : batch.state,
        summary: `${batch.supersededBy ? 'Replaced' : 'Discarded'} Planner proposal${titles ? ` for ${titles}` : ''}; nothing was saved from this preview` };
    }
    const summary = batch.items.filter((item) => item.selected).map((item) => {
      const title = (item.before?.title ?? item.after?.title ?? 'Planner item').slice(0, 140);
      const verb = item.kind === 'remove' ? 'removal' : item.before ? 'change' : 'creation';
      return item.state === 'applied' ? `${verb === 'removal' ? 'Removed' : 'Saved'} ${title}`
        : item.state === 'failed' ? `Failed ${verb} of ${title}${item.error ? `: ${item.error}` : ''}`
          : `Proposed ${verb} of ${title}`;
    }).join('; ');
    return { kind: ref.kind, state: batch.state, summary: summary || 'Planner change',
      details: { items: batch.items.filter((item) => item.selected).map((item) => ({
        title: item.after?.title ?? item.before?.title, operation: item.kind, state: item.state,
        error: item.error, changes: fieldChanges(item.before as unknown as Record<string, unknown> | null,
          item.after as unknown as Record<string, unknown> | null, ['title', 'dueDate', 'dueTime',
            'studyDurationMinutes', 'status', 'priority', 'notes', 'courseCode', 'remindersEnabled', 'reminders',
            'notificationText', 'pinnedAt']),
      })) } };
  }
  if (ref.kind === 'calendarProposal') {
    const proposal = database.getPaCalendarProposal(accountId, ref.id);
    if (!proposal) return null;
    if (proposal.kind === 'delete' && proposal.deletion) {
      const deletion = proposal.deletion;
      const state = proposal.supersededBy ? 'superseded' : proposal.state === 'pending' && proposal.lastApplyError
        ? deletion.parentApplied ? 'partial' : 'failed' : proposal.state;
      const result = proposal.state === 'applied'
        ? deletion.outcome === 'already_absent' ? 'Google confirmed the target was already absent; Tendo did not perform a new deletion'
          : deletion.outcome === 'verified_after_attempt' ? 'Google confirmed the deletion effect after an unconfirmed attempt'
            : 'Google confirmed the approved deletion'
        : state === 'partial' ? 'The series change completed, but deletion of remaining exceptions is not confirmed'
          : state === 'failed' ? 'Deletion was not confirmed'
            : state === 'dismissed' || state === 'superseded' ? 'This unapplied deletion preview was discarded or replaced'
              : 'Deletion proposed only; nothing has been deleted';
      return { kind: ref.kind, state, summary: `${result}: ${proposal.title}. Scope: ${PA_CALENDAR_DELETE_SCOPE_LABELS[deletion.scope]}.${proposal.lastApplyError ? ` ${proposal.lastApplyError}` : ''}`,
        details: { title: proposal.title, calendarId: proposal.calendarId, scope: deletion.scope,
          originalStartsAt: deletion.originalStartsAt, notificationChoice: deletion.sendUpdates,
          outcome: deletion.outcome ?? null, parentApplied: deletion.parentApplied ?? false,
          exceptionsCompleted: deletion.exceptions.filter((item) => item.applied).length,
          exceptionsTotal: deletion.exceptions.length, error: proposal.lastApplyError ?? null } };
    }
    const verb = proposal.kind === 'move' ? 'move' : 'creation';
    const state = proposal.supersededBy ? 'superseded'
      : proposal.state === 'pending' && proposal.lastApplyError ? 'failed' : proposal.state;
    return { kind: ref.kind, state, details: { title: proposal.title, calendarId: proposal.calendarId,
      startsAt: proposal.startsAt, endsAt: proposal.endsAt, error: proposal.lastApplyError ?? null },
      summary: proposal.lastApplyError && proposal.state === 'pending'
        ? `Google Calendar ${verb} for ${proposal.title.slice(0, 140)} was not confirmed: ${proposal.lastApplyError}`
        : `${proposal.supersededBy ? 'Replaced' : proposal.state === 'applied' ? 'Applied' : proposal.state === 'dismissed' ? 'Dismissed' : 'Proposed'} Google Calendar ${verb} for ${proposal.title.slice(0, 140)} at ${proposal.startsAt} to ${proposal.endsAt}` };
  }
  if (ref.kind === 'revisionBatch') {
    const batch = database.getPaRevisionBatch(accountId, ref.id);
    if (!batch) return null;
    if (batch.state === 'dismissed') {
      const exams = [...new Set(batch.items.map((item) => item.examTitle))].slice(0, 3).join(', ');
      return { kind: ref.kind, state: batch.supersededBy ? 'superseded' : batch.state,
        summary: `${batch.supersededBy ? 'Replaced' : 'Discarded'} Revision plan${exams ? ` for ${exams}` : ''}; nothing was saved from this preview` };
    }
    const details = batch.items.filter((item) => item.selected).map((item) => {
      const planner = item.plannerState === 'applied' ? 'Planner saved'
        : item.plannerState === 'failed' ? 'Planner failed' : 'Planner not saved';
      const calendar = item.copyToCalendar ? `; Calendar ${item.calendarState === 'applied' ? 'saved'
        : item.calendarState === 'failed' ? 'failed' : 'not changed'}` : '';
      return `${item.plannerItem.title}: ${planner}${calendar}${item.error ? ` (${item.error})` : ''}`;
    }).join('; ');
    return { kind: ref.kind, state: batch.state,
      summary: details || 'No Revision Sessions selected' };
  }
  if (ref.kind === 'marksBatch') {
    const batch = database.getPaMarksBatch(accountId, ref.id);
    return batch ? { kind: ref.kind, state: batch.supersededBy ? 'superseded' : batch.state,
      details: { items: batch.items.filter((item) => item.selected).map((item) => ({
        course: item.after.courseCode, state: item.state, error: item.error,
        changes: fieldChanges(item.before as unknown as Record<string, unknown>,
          item.after as unknown as Record<string, unknown>, ['courseName', 'creditHours', 'targetPercent',
            'finalExamWeight', 'projectedFinalPercent', 'manualGradePoint', 'components']),
      })) },
      summary: batch.state === 'dismissed' ? `${batch.supersededBy ? 'Replaced' : 'Discarded'} Marks changes; nothing was saved from this preview`
        : batch.items.filter((item) => item.selected).map((item) => {
          const course = `${item.after.courseCode} ${item.after.courseName}`.trim();
          return item.state === 'applied' ? `Saved Marks plan for ${course}`
            : item.state === 'failed' ? `Failed Marks change for ${course}${item.error ? `: ${item.error}` : ''}`
              : `Proposed Marks change for ${course}`;
        }).join('; ') || 'Marks changes' } : null;
  }
  if (ref.kind === 'marksPlanProposal') {
    const proposal = database.getPaMarksPlanProposal(accountId, ref.id);
    return proposal ? { kind: ref.kind, state: proposal.supersededBy ? 'superseded' : proposal.state,
      summary: `${proposal.supersededBy ? 'Replaced' : proposal.state === 'dismissed' ? 'Discarded' : proposal.kind} Marks plan ${proposal.after?.courseCode ?? proposal.before?.courseCode ?? ''}`.trim() } : null;
  }
  if (ref.kind === 'followUpProposal') {
    const proposal = database.getPaFollowUpProposal(accountId, ref.id);
    return proposal ? { kind: ref.kind, state: proposal.state,
      summary: `${proposal.state === 'dismissed' ? 'Discarded' : 'Proposed'} PA follow-up ${proposal.followUp.text.slice(0, 140)}` } : null;
  }
  if (ref.kind === 'attachmentRequest') {
    const request = database.getPaAttachmentRequest(accountId, ref.id);
    return request ? { kind: ref.kind, state: request.supersededBy ? 'superseded' : request.state,
      summary: request.state === 'dismissed'
        ? `${request.supersededBy ? 'Replaced' : 'Discarded'} attachment request for ${request.plannerItemTitle}; no file was attached`
        : request.state === 'prepared' ? `File attachment for ${request.plannerItemTitle} is ready for Planner review`
          : `Waiting for a file to attach to ${request.plannerItemTitle}` } : null;
  }
  if (ref.kind === 'gradeSettingsProposal') {
    const proposal = database.getPaGradeSettingsProposal(accountId, ref.id);
    return proposal ? { kind: ref.kind, state: proposal.supersededBy ? 'superseded' : proposal.state,
      summary: proposal.state === 'applied'
        ? `Saved Marks baseline: prior CGPA ${proposal.after.priorCgpa}, earned credits ${proposal.after.totalEarnedCredits}, transferred credits ${proposal.after.transferredCredits}`
        : proposal.state === 'failed' ? `Marks baseline was not saved: ${proposal.error ?? 'Apply failed'}`
          : proposal.state === 'dismissed' ? `${proposal.supersededBy ? 'Replaced' : 'Discarded'} Marks baseline preview; nothing was saved`
          : `Proposed Marks baseline: prior CGPA ${proposal.after.priorCgpa}, earned credits ${proposal.after.totalEarnedCredits}, transferred credits ${proposal.after.transferredCredits}` } : null;
  }
  if (ref.kind === 'resultLabelProposal') {
    const proposal = database.getPaResultLabelProposal(accountId, ref.id);
    return proposal ? { kind: ref.kind, state: proposal.supersededBy ? 'superseded' : proposal.state,
      summary: proposal.state === 'applied' ? `Saved result term label ${proposal.after}`
        : proposal.state === 'failed' ? `Result term label was not saved: ${proposal.error ?? 'Apply failed'}`
          : proposal.state === 'dismissed' ? `${proposal.supersededBy ? 'Replaced' : 'Discarded'} result term label preview; nothing was saved`
          : `Proposed result term label ${proposal.after}` } : null;
  }
  if (ref.kind === 'notificationBatch') {
    const batch = database.getPaNotificationBatch(accountId, ref.id);
    return batch ? { kind: ref.kind, state: batch.supersededBy ? 'superseded' : batch.state,
      summary: batch.state === 'applied' ? 'Saved Profile notification settings'
        : batch.state === 'failed' ? `Notification settings were not saved: ${batch.error ?? 'Apply failed'}`
          : batch.state === 'dismissed' ? `${batch.supersededBy ? 'Replaced' : 'Discarded'} notification settings preview; nothing was saved`
          : 'Proposed Profile notification settings' } : null;
  }
  if (ref.kind === 'semesterProposal') {
    const proposal = database.getPaSemesterProposal(accountId, ref.id);
    return proposal ? { kind: ref.kind, state: proposal.supersededBy ? 'superseded' : proposal.state,
      summary: proposal.state === 'applied'
        ? `Closed ${proposal.currentLabel} and opened ${proposal.nextLabel}`
        : proposal.state === 'failed' ? `Semester change did not finish: ${proposal.error ?? 'Apply failed'}`
          : proposal.state === 'dismissed' ? `${proposal.supersededBy ? 'Replaced' : 'Discarded'} semester preview; nothing was changed`
          : `Proposed closing ${proposal.currentLabel} and opening ${proposal.nextLabel}` } : null;
  }
  return null;
}

const ignoredWords = new Set(['what', 'when', 'where', 'which', 'that', 'this', 'there', 'their', 'them',
  'about', 'would', 'could', 'should', 'have', 'from', 'with', 'your', 'mine', 'please', 'then',
  'change', 'changed', 'changing', 'tell', 'said', 'previous', 'request', 'requests']);

function terms(text: string): Set<string> {
  return new Set(text.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu)?.filter((word) => !ignoredWords.has(word)) ?? []);
}

export function buildPaChatRecall(database: DatabaseService, accountId: string, chatId: string | null,
  question: string): PaChatRecall {
  if (!chatId || database.getSelectedAccountId() !== accountId || !database.getPaChat(accountId, chatId)) {
    return { chatActions: [], relevantPastRequests: [] };
  }
  const messages = database.listPaMessages(accountId, chatId);
  const groups: PaChatActionHistory[] = [];
  let lastUserRequest = '';
  for (const message of messages) {
    if (message.role === 'user') { lastUserRequest = message.text; continue; }
    if (!message.actionRefs?.length || !lastUserRequest) continue;
    const actions = message.actionRefs.slice(0, 4).flatMap((ref) => {
      const action = getPaVerifiedChatAction(database, accountId, ref);
      return action ? [action] : [];
    });
    if (actions.length) groups.push({ request: lastUserRequest.slice(0, 500), actions });
  }
  const otherChats = new Map<string, PaChatActionHistory>();
  for (const anchor of database.listRecentPaActionAnchors(accountId, chatId)) {
    const action = getPaVerifiedChatAction(database, accountId, anchor);
    if (!action) continue;
    const group = otherChats.get(anchor.messageId) ?? { request: 'Earlier action in this Profile', actions: [] };
    group.actions.push(action);
    otherChats.set(anchor.messageId, group);
  }
  const chatActions = [...groups.slice(-5).reverse(), ...[...otherChats.values()].slice(0, 3)].slice(0, 8);
  const questionTerms = terms(question);
  const older = messages.slice(0, -8);
  const relevantPastRequests = questionTerms.size ? older.flatMap((message, index) => {
    if (message.role !== 'user') return [];
    const overlap = [...terms(message.text)].filter((term) => questionTerms.has(term)).length;
    return overlap ? [{ text: message.text.slice(0, 500), overlap, index }] : [];
  }).sort((a, b) => b.overlap - a.overlap || b.index - a.index).slice(0, 3).map((item) => item.text) : [];
  return { chatActions, relevantPastRequests };
}
