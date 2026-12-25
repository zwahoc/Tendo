import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { PaActionKind, PaAttachmentRequest, PaBrief, PaCalendarDraftQuestion, PaCalendarProposal, PaCalendarTimeQuestion, PaChat, PaFollowUp, PaFollowUpProposal, PaGradeSettingsProposal, PaMarksBatch, PaMarksPlanProposal, PaMessage, PaNotificationBatch, PaPlannerBatch, PaResultLabelProposal, PaRevisionBatch, PaSemesterProposal, PaSendResult, PaSourceRef, PaStatus, PaTurnProgress } from '../shared/pa';
import { TendoAiGradeSettingsReview } from './TendoAiGradeSettingsReview';
import { TendoAiResultLabelReview } from './TendoAiResultLabelReview';
import { TendoAiAttachmentRequest } from './TendoAiAttachmentRequest';
import { TendoAiFollowUpReview } from './TendoAiFollowUpReview';
import { TendoAiCalendarTimeQuestions } from './TendoAiCalendarTimeQuestions';
import { TendoAiAutoReview } from './TendoAiAutoReview';
import { TendoCalendarHealthWarning } from './TendoCalendarReconnect';
import { TendoAiCalendarReview } from './TendoAiCalendarReview';
import { TendoAiCombinedReview } from './TendoAiCombinedReview';
import { TendoAiMarksReview } from './TendoAiMarksReview';
import { TendoAiMarksPlanReview } from './TendoAiMarksPlanReview';
import { TendoAiNotificationReview } from './TendoAiNotificationReview';
import { TendoAiPlannerReview } from './TendoAiPlannerReview';
import { TendoAiRevisionReview } from './TendoAiRevisionReview';
import { TendoAiScheduleReview } from './TendoAiScheduleReview';
import type { PaSchedulePlan } from '../shared/pa';
import { TendoAiSemesterReview } from './TendoAiSemesterReview';
import { TendoAiSources } from './TendoAiSources';
import { Dialog } from './Dialog';
import { PaReviewExecutionContext } from './pa-review-execution';
import { TendoAiChatList } from './TendoAiChatList';
import { TendoAiRenameDialog } from './TendoAiRenameDialog';

type PaPage = 'courses' | 'planner' | 'marks';
type View = 'chat' | 'list' | 'inbox';

function visibleReviews<T extends { state: string }>(items: T[]): T[] {
  return items.filter((item) => item.state !== 'dismissed');
}

function mergeInboxReceipts<T>(current: T[], saved: T[], key: (item: T) => string, updatedAt: (item: T) => string): T[] {
  const merged = new Map(current.map((item) => [key(item), item]));
  for (const item of saved) {
    const newer = merged.get(key(item));
    if (!newer || Date.parse(updatedAt(newer)) <= Date.parse(updatedAt(item))) merged.set(key(item), item);
  }
  return [...merged.values()];
}

function newReviewKey(result: PaSendResult): string | null {
  if (result.plannerBatchId && result.calendarProposalId) {
    return `combined:${result.plannerBatchId}:${result.calendarProposalId}`;
  }
  const choices: Array<[string, string | undefined]> = [
    ['revisionBatch', result.revisionBatchId], ['plannerBatch', result.plannerBatchId],
    ['calendarProposal', result.calendarProposalId], ['marksBatch', result.marksBatchId],
    ['marksPlanProposal', result.marksPlanProposalId], ['followUpProposal', result.followUpProposalId],
    ['gradeSettingsProposal', result.gradeSettingsProposalId], ['resultLabelProposal', result.resultLabelProposalId],
    ['notificationBatch', result.notificationBatchId], ['semesterProposal', result.semesterProposalId],
    ['schedulePlan', result.schedulePlanId],
  ];
  const first = choices.find(([, id]) => id);
  return first ? `${first[0]}:${first[1]}` : null;
}

function AiMark() {
  return <span className="pa-mark" aria-hidden="true"><i /><i /><i /></span>;
}

function HeaderIcon({ name }: { name: 'chats' | 'plus' | 'inbox' | 'close' }) {
  const paths = {
    chats: <><path d="M4 5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 3V7a2 2 0 0 1 2-2Z"/><path d="M20 9h1a2 2 0 0 1 2 2v8l-3-2h-2"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    inbox: <><path d="M4 4h16l2 13v3H2v-3L4 4Z"/><path d="M2 15h6l2 3h4l2-3h6"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>;
}

export function TendoAiLauncher({ onClick }: { onClick: () => void }) {
  return <button className="pa-launcher" type="button" onClick={onClick} aria-label="Open Tendo AI"><AiMark />Tendo AI</button>;
}

export function TendoAiPanel({ accountId, page, archiveLabel, initialView, revision, open = true, onClose, onOpenSettings, onOpenSource, onOpenMarks, onWorkspaceChanged, onSemesterApplied }: {
  accountId: string;
  page: PaPage;
  archiveLabel: string | null;
  initialView: View;
  revision: number;
  open?: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenSource: (source: PaSourceRef) => void;
  onOpenMarks?: () => void;
  onWorkspaceChanged?: () => void;
  onSemesterApplied?: () => void;
}) {
  const [status, setStatus] = useState<PaStatus | null>(null);
  const [assistantName, setAssistantName] = useState('Tendo AI');
  const [chats, setChats] = useState<PaChat[]>([]);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<PaMessage[]>([]);
  const [view, setView] = useState<View>(initialView);
  const [briefs, setBriefs] = useState<PaBrief[]>([]);
  const [followUps, setFollowUps] = useState<PaFollowUp[]>([]);
  const [inboxReadBusy, setInboxReadBusy] = useState(false);
  const [inboxReadError, setInboxReadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [requestBusy, setBusy] = useState(false);
  const [actionExecution, setActionExecution] = useState<string | null>(null);
  const busy = requestBusy || actionExecution !== null;
  const [pendingTurn, setPendingTurn] = useState<{ requestId: string; text: string; phase: string;
    stage: PaTurnProgress['phase'] | 'stopping'; streamed: string; retryLast: boolean } | null>(null);
  const [actionReportPending, setActionReportPending] = useState(false);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'chat'; chat: PaChat } | { kind: 'assistant' } | null>(null);
  const [proposalRefresh, setProposalRefresh] = useState(0);
  const [calendarQuestion, setCalendarQuestion] = useState<PaCalendarDraftQuestion | null>(null);
  const [revisionBatches, setRevisionBatches] = useState<PaRevisionBatch[]>([]);
  const [schedulePlans, setSchedulePlans] = useState<PaSchedulePlan[]>([]);
  const [calendarProposals, setCalendarProposals] = useState<PaCalendarProposal[]>([]);
  const [plannerBatches, setPlannerBatches] = useState<PaPlannerBatch[]>([]);
  const [marksBatches, setMarksBatches] = useState<PaMarksBatch[]>([]);
  const [marksPlanProposals, setMarksPlanProposals] = useState<PaMarksPlanProposal[]>([]);
  const [attachmentRequests, setAttachmentRequests] = useState<PaAttachmentRequest[]>([]);
  const [followUpProposals, setFollowUpProposals] = useState<PaFollowUpProposal[]>([]);
  const [gradeSettingsProposals, setGradeSettingsProposals] = useState<PaGradeSettingsProposal[]>([]);
  const [resultLabelProposals, setResultLabelProposals] = useState<PaResultLabelProposal[]>([]);
  const [notificationBatches, setNotificationBatches] = useState<PaNotificationBatch[]>([]);
  const [incomingOpen, setIncomingOpen] = useState(false);
  const [incomingText, setIncomingText] = useState('');
  const [incomingError, setIncomingError] = useState<string | null>(null);
  const [semesterProposals, setSemesterProposals] = useState<PaSemesterProposal[]>([]);
  const [autoReview, setAutoReview] = useState<{ key: string; chatId: string; secondsLeft: number; deadlineAt: number } | null>(null);
  const [revisionTimeQuestion, setRevisionTimeQuestion] = useState<PaCalendarTimeQuestion | null>(null);
const [revisionRetryPrompt, setRevisionRetryPrompt] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const followReplyRef = useRef(true);
  const selectedChatRef = useRef<string | null>(null);
  const reportingActionsRef = useRef(new Set<string>());
  const reportAgainRef = useRef(new Set<string>());
  useEffect(() => { selectedChatRef.current = selectedChatId; }, [selectedChatId]);
  const scrollOnCompletedTurnRef = useRef(false);
  const revealRequestRef = useRef<string | null>(null);
  const revealTargetRef = useRef('');
  const revealShownRef = useRef('');
  const revealHadChunksRef = useRef(false);
  const revealTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const revealWaitersRef = useRef<Array<() => void>>([]);

  function stopRevealTimer() {
    if (revealTimerRef.current) clearInterval(revealTimerRef.current);
    revealTimerRef.current = null;
    for (const resolve of revealWaitersRef.current.splice(0)) resolve();
  }

  function resetReveal(requestId: string | null) {
    stopRevealTimer();
    revealRequestRef.current = requestId;
    revealTargetRef.current = '';
    revealShownRef.current = '';
    revealHadChunksRef.current = false;
  }

  function showNextRevealPiece(requestId: string) {
    if (revealRequestRef.current !== requestId) return;
    const remaining = revealTargetRef.current.slice(revealShownRef.current.length);
    if (!remaining) { stopRevealTimer(); return; }
    revealShownRef.current += Array.from(remaining).slice(0, revealShownRef.current ? 12 : 20).join('');
    const shown = revealShownRef.current;
    setPendingTurn((turn) => turn?.requestId === requestId ? { ...turn, streamed: shown } : turn);
    if (shown.length === revealTargetRef.current.length) stopRevealTimer();
  }

  function appendReveal(requestId: string, delta: string) {
    if (revealRequestRef.current !== requestId || !delta) return;
    revealHadChunksRef.current = true;
    revealTargetRef.current += delta;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      revealShownRef.current = revealTargetRef.current;
      const shown = revealShownRef.current;
      setPendingTurn((turn) => turn?.requestId === requestId ? { ...turn, streamed: shown } : turn);
      stopRevealTimer();
      return;
    }
    if (!revealTimerRef.current) {
      if (!revealShownRef.current) showNextRevealPiece(requestId);
      if (revealShownRef.current.length < revealTargetRef.current.length) {
        revealTimerRef.current = setInterval(() => showNextRevealPiece(requestId), 45);
      }
    }
  }

  async function waitForReveal(requestId: string, finalAnswer: string | undefined) {
    if (revealRequestRef.current !== requestId || !revealHadChunksRef.current) return;
    if (finalAnswer?.startsWith(revealTargetRef.current)) {
      appendReveal(requestId, finalAnswer.slice(revealTargetRef.current.length));
    } else if (finalAnswer && finalAnswer !== revealTargetRef.current) return;
    if (revealShownRef.current.length < revealTargetRef.current.length) {
      await new Promise<void>((resolve) => revealWaitersRef.current.push(resolve));
    }
  }

  useEffect(() => () => { stopRevealTimer(); }, []);

  useEffect(() => {
    if (!autoReview) return;
    if (!open || view !== 'chat' || archiveLabel || selectedChatId !== autoReview.chatId) {
      setAutoReview(null);
      return;
    }
    const timer = setInterval(() => setAutoReview((current) => {
      if (!current || current.key !== autoReview.key) return current;
      const secondsLeft = Math.max(0, Math.ceil((current.deadlineAt - Date.now()) / 1_000));
      return secondsLeft === current.secondsLeft ? current : { ...current, secondsLeft };
    }), 100);
    return () => clearInterval(timer);
  }, [autoReview?.key, autoReview?.chatId, open, view, archiveLabel, selectedChatId]);

  useEffect(() => {
    const field = composerRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.max(43, Math.min(field.scrollHeight, 152))}px`;
    field.style.overflowY = field.scrollHeight > 152 ? 'auto' : 'hidden';
  }, [draft, view, status?.hasApiKey, open]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!open || !body || view !== 'chat') return;
    const completedTurn = scrollOnCompletedTurnRef.current && !pendingTurn;
    if (!followReplyRef.current && !completedTurn) return;
    if (pendingTurn) {
      const answer = body.querySelector<HTMLElement>('.pa-pending-answer');
      if (answer) {
        const overflow = answer.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
        if (overflow > 0) body.scrollTop += overflow + 8;
        return;
      }
    }
    body.scrollTop = Math.max(0, body.scrollHeight - body.clientHeight);
    if (completedTurn) {
      scrollOnCompletedTurnRef.current = false;
      followReplyRef.current = true;
    }
  }, [open, view, messages, pendingTurn, revisionBatches, schedulePlans, calendarProposals, plannerBatches, marksBatches,
    marksPlanProposals, attachmentRequests, followUpProposals, gradeSettingsProposals,
    resultLabelProposals, notificationBatches, semesterProposals, proposalRefresh,
    calendarQuestion, error, actionExecution, actionReportPending]);

  useEffect(() => {
    let active = true;
    void Promise.all([window.tendo.getPaStatus(), window.tendo.listPaChats(accountId), window.tendo.listPaBriefs(accountId), window.tendo.getPaPreferences(accountId)]).then(async ([paStatus, chatState, briefState, savedPreferences]) => {
      if (!active) return;
      if (paStatus.ok) setStatus(paStatus.data);
      if (briefState.ok) setBriefs(briefState.data);
      const savedFollowUps = await window.tendo.listPaFollowUps?.(accountId);
      if (active && savedFollowUps?.ok) setFollowUps(savedFollowUps.data);
      if (savedPreferences.ok) setAssistantName(savedPreferences.data.assistantName);
      if (!chatState.ok) { setError(chatState.message); return; }
      setChats(chatState.data.chats);
      setSelectedChatId(chatState.data.selectedChatId);
      if (chatState.data.selectedChatId) {
        const turns = await window.tendo.listPaMessages(accountId, chatState.data.selectedChatId);
        if (active && turns.ok) setMessages(turns.data);
        const batches = await window.tendo.listPaRevisionBatches?.(accountId, chatState.data.selectedChatId);
        if (active && batches?.ok) setRevisionBatches(batches.data);
        const schedules = await window.tendo.listPaSchedulePlans?.(accountId, chatState.data.selectedChatId);
        if (active && schedules?.ok) setSchedulePlans(schedules.data);
        const calendarActions = await window.tendo.listPaCalendarProposals?.(accountId, chatState.data.selectedChatId);
        if (active && calendarActions?.ok) setCalendarProposals(calendarActions.data);
        const plannerChanges = await window.tendo.listPaPlannerBatches?.(accountId, chatState.data.selectedChatId);
        if (active && plannerChanges?.ok) setPlannerBatches(plannerChanges.data);
        const marksChanges = await window.tendo.listPaMarksBatches?.(accountId, chatState.data.selectedChatId);
        if (active && marksChanges?.ok) setMarksBatches(marksChanges.data);
        const marksPlans = await window.tendo.listPaMarksPlanProposals?.(accountId, chatState.data.selectedChatId);
        if (active && marksPlans?.ok) setMarksPlanProposals(marksPlans.data);
        const attachments = await window.tendo.listPaAttachmentRequests?.(accountId, chatState.data.selectedChatId);
        if (active && attachments?.ok) setAttachmentRequests(attachments.data);
        const followUpChanges = await window.tendo.listPaFollowUpProposals?.(accountId, chatState.data.selectedChatId);
        if (active && followUpChanges?.ok) setFollowUpProposals(followUpChanges.data);
        const gradeChanges = await window.tendo.listPaGradeSettingsProposals?.(accountId, chatState.data.selectedChatId);
        if (active && gradeChanges?.ok) setGradeSettingsProposals(gradeChanges.data);
        const resultLabels = await window.tendo.listPaResultLabelProposals?.(accountId, chatState.data.selectedChatId);
        if (active && resultLabels?.ok) setResultLabelProposals(resultLabels.data);
        const alertChanges = await window.tendo.listPaNotificationBatches?.(accountId, chatState.data.selectedChatId);
        if (active && alertChanges?.ok) setNotificationBatches(alertChanges.data);
        const semesterChanges = await window.tendo.listPaSemesterProposals?.(accountId, chatState.data.selectedChatId);
        if (active && semesterChanges?.ok) setSemesterProposals(semesterChanges.data);
      }
    });
    return () => { active = false; };
  }, [accountId]);

  useEffect(() => {
    let active = true;
    void window.tendo.listPaBriefs(accountId).then((result) => { if (active && result.ok) setBriefs(result.data); });
    void window.tendo.listPaFollowUps?.(accountId).then((result) => { if (active && result.ok) setFollowUps(result.data); });
    return () => { active = false; };
  }, [accountId, revision, open]);

  useEffect(() => window.tendo.onPaInboxChanged?.((changedAccountId) => {
    if (changedAccountId !== accountId) return;
    void window.tendo.listPaBriefs(accountId).then((result) => { if (result.ok) setBriefs(result.data); });
    void window.tendo.listPaFollowUps(accountId).then((result) => { if (result.ok) setFollowUps(result.data); });
  }), [accountId]);

  useEffect(() => { setView(initialView); }, [initialView]);
  useEffect(() => {
    if (!revision) return;
    let active = true;
    void window.tendo.getPaPreferences(accountId).then((result) => { if (active && result.ok) setAssistantName(result.data.assistantName); });
    return () => { active = false; };
  }, [accountId, revision]);

  useEffect(() => {
    let active = true;
    const stop = window.tendo.onPaChatsChanged?.((id) => {
      if (id !== accountId) return;
      void window.tendo.listPaChats(accountId).then((result) => { if (active && result.ok) setChats(result.data.chats); });
      void window.tendo.getPaPreferences(accountId).then((result) => { if (active && result.ok) setAssistantName(result.data.assistantName); });
    });
    return () => { active = false; stop?.(); setRenaming(null); };
  }, [accountId]);

  useEffect(() => window.tendo.onPaTurnProgress?.((progress) => {
    if (progress.requestId !== revealRequestRef.current) return;
    if (progress.delta === '') {
      resetReveal(progress.requestId);
      setPendingTurn((turn) => turn?.requestId === progress.requestId
        ? { ...turn, stage: progress.phase, phase: progress.text, streamed: '' } : turn);
      return;
    }
    setPendingTurn((turn) => turn?.requestId === progress.requestId
      ? { ...turn, stage: progress.phase, phase: progress.text } : turn);
    appendReveal(progress.requestId, progress.delta ?? '');
  }), []);

  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => { if (open && !incomingOpen && !renaming && event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [onClose, open, incomingOpen, renaming]);

  async function chooseChat(chatId: string) {
    setAutoReview(null);
    setError(null);
    followReplyRef.current = true;
    const result = await window.tendo.selectPaChat(accountId, chatId);
    if (!result.ok) { setError(result.message); return; }
    const turns = await window.tendo.listPaMessages(accountId, chatId);
    setChats(result.data.chats);
    setSelectedChatId(chatId);
    setMessages(turns.ok ? turns.data : []);
    const batches = await window.tendo.listPaRevisionBatches?.(accountId, chatId);
    setRevisionBatches(batches?.ok ? batches.data : []);
    const schedules = await window.tendo.listPaSchedulePlans?.(accountId, chatId);
    setSchedulePlans(schedules?.ok ? schedules.data : []);
    const calendarActions = await window.tendo.listPaCalendarProposals?.(accountId, chatId);
    setCalendarProposals(calendarActions?.ok ? calendarActions.data : []);
    const plannerChanges = await window.tendo.listPaPlannerBatches?.(accountId, chatId);
    setPlannerBatches(plannerChanges?.ok ? plannerChanges.data : []);
    const marksChanges = await window.tendo.listPaMarksBatches?.(accountId, chatId);
    setMarksBatches(marksChanges?.ok ? marksChanges.data : []);
    const marksPlans = await window.tendo.listPaMarksPlanProposals?.(accountId, chatId);
    setMarksPlanProposals(marksPlans?.ok ? marksPlans.data : []);
    const attachments = await window.tendo.listPaAttachmentRequests?.(accountId, chatId);
    setAttachmentRequests(attachments?.ok ? attachments.data : []);
    const followUpChanges = await window.tendo.listPaFollowUpProposals?.(accountId, chatId);
    setFollowUpProposals(followUpChanges?.ok ? followUpChanges.data : []);
    const gradeChanges = await window.tendo.listPaGradeSettingsProposals?.(accountId, chatId);
    setGradeSettingsProposals(gradeChanges?.ok ? gradeChanges.data : []);
    const resultLabels = await window.tendo.listPaResultLabelProposals?.(accountId, chatId);
    setResultLabelProposals(resultLabels?.ok ? resultLabels.data : []);
    const alertChanges = await window.tendo.listPaNotificationBatches?.(accountId, chatId);
    setNotificationBatches(alertChanges?.ok ? alertChanges.data : []);
    const semesterChanges = await window.tendo.listPaSemesterProposals?.(accountId, chatId);
    setSemesterProposals(semesterChanges?.ok ? semesterChanges.data : []);
    setCalendarQuestion(null);
    setRevisionTimeQuestion(null);
    setView('chat');
  }

  async function newChat() {
    setError(null);
    followReplyRef.current = true;
    const result = await window.tendo.createPaChat(accountId);
    if (!result.ok) { setError(result.message); return; }
    setChats(result.data.chats);
    setSelectedChatId(result.data.selectedChatId);
    setMessages([]);
    setDraft(''); setFailedPrompt(null); setAutoReview(null); setCalendarProposals([]);
    setRevisionBatches([]);
    setSchedulePlans([]);
    setPlannerBatches([]);
    setMarksBatches([]);
    setMarksPlanProposals([]);
    setAttachmentRequests([]);
    setFollowUpProposals([]);
    setGradeSettingsProposals([]);
    setResultLabelProposals([]);
    setNotificationBatches([]);
    setSemesterProposals([]);
    setCalendarQuestion(null);
    setRevisionTimeQuestion(null);
    setView('chat');
  }

  async function deleteChat(chatId: string) {
    const result = await window.tendo.deletePaChat(accountId, chatId);
    setDeletingId(null);
    if (!result.ok) { setError(result.message); return; }
    setChats(result.data.chats);
    setSelectedChatId(result.data.selectedChatId);
    if (!result.data.selectedChatId) setMessages([]);
    if (!result.data.selectedChatId) setRevisionBatches([]);
    if (!result.data.selectedChatId) setSchedulePlans([]);
    if (!result.data.selectedChatId) setPlannerBatches([]);
    if (!result.data.selectedChatId) setMarksBatches([]);
    if (!result.data.selectedChatId) setMarksPlanProposals([]);
    if (!result.data.selectedChatId) setAttachmentRequests([]);
    if (!result.data.selectedChatId) setFollowUpProposals([]);
    if (!result.data.selectedChatId) setGradeSettingsProposals([]);
    if (!result.data.selectedChatId) setResultLabelProposals([]);
    if (!result.data.selectedChatId) setNotificationBatches([]);
    if (!result.data.selectedChatId) setSemesterProposals([]);
  }

  async function readBrief(date: string) {
    const result = await window.tendo.markPaBriefRead(accountId, date);
    if (result.ok) setBriefs(result.data);
  }

  async function readAllInbox() {
    if (inboxReadBusy) return;
    setInboxReadBusy(true);
    setInboxReadError(null);
    try {
      const result = await window.tendo.markAllPaInboxRead(accountId);
      if (!result.ok) { setInboxReadError(result.message); return; }
      // Preserve alerts delivered while the read receipt was in flight.
      setBriefs((current) => mergeInboxReceipts(current, result.data.briefs, (brief) => brief.date, (brief) => brief.generatedAt));
      setFollowUps((current) => mergeInboxReceipts(current, result.data.followUps, (item) => item.id, (item) => item.updatedAt));
    } catch {
      setInboxReadError('Could not mark the inbox as read. Try again.');
    } finally { setInboxReadBusy(false); }
  }

  async function readFollowUp(id: string) {
    const result = await window.tendo.markPaFollowUpRead(accountId, id);
    if (result.ok) setFollowUps(result.data);
  }

  async function dismissFollowUp(id: string) {
    const result = await window.tendo.dismissPaFollowUp(accountId, id);
    if (result.ok) setFollowUps(result.data);
  }

  async function send(text: string, retryLast = false) {
    if (!text.trim() || busy) return;
    setAutoReview(null);
    const requestId = crypto.randomUUID();
    setBusy(true);
    setError(null);
    setFailedPrompt(null);
    if (!retryLast) setDraft('');
    followReplyRef.current = true;
    resetReveal(requestId);
    setPendingTurn({ requestId, text, stage: 'reading', phase: 'Reading Tendo records', streamed: '', retryLast });
    let result;
    try { result = await window.tendo.sendPaMessage(accountId, selectedChatId, text, page, requestId, retryLast); }
    catch {
      resetReveal(null);
      setBusy(false);
      setPendingTurn(null);
      setFailedPrompt(text);
      setError('Tendo AI lost the connection to this request. Retry this message.');
      return;
    }
    if (!result.ok) {
      resetReveal(null);
      setBusy(false);
      setPendingTurn(null);
      setError(result.message);
      setFailedPrompt(text);
      const state = await window.tendo.listPaChats(accountId);
      if (state.ok) {
        setChats(state.data.chats);
        setSelectedChatId(state.data.selectedChatId);
        if (state.data.selectedChatId) {
          const turns = await window.tendo.listPaMessages(accountId, state.data.selectedChatId);
          if (turns.ok) setMessages(turns.data);
        }
      }
      return;
    }
    await waitForReveal(requestId, result.data.messages.at(-1)?.role === 'assistant'
      ? result.data.messages.at(-1)?.text : undefined);
    resetReveal(null);
    setBusy(false);
    setPendingTurn(null);
    scrollOnCompletedTurnRef.current = true;
    setSelectedChatId(result.data.chatId);
    setMessages(result.data.messages);
    if (result.data.followUpsChanged) {
      const followUps = await window.tendo.listPaFollowUps(accountId);
      if (followUps.ok) setFollowUps(followUps.data);
    }
    if (result.data.revisionBatchId) {
      const batches = await window.tendo.listPaRevisionBatches?.(accountId, result.data.chatId);
      if (batches?.ok) setRevisionBatches(batches.data);
    }
    if (result.data.schedulePlanId) {
      const schedules = await window.tendo.listPaSchedulePlans?.(accountId, result.data.chatId);
      if (schedules?.ok) setSchedulePlans(schedules.data);
    }
    if (result.data.plannerBatchId) {
      const batches = await window.tendo.listPaPlannerBatches?.(accountId, result.data.chatId);
      if (batches?.ok) setPlannerBatches(batches.data);
    }
    if (result.data.marksBatchId) {
      const batches = await window.tendo.listPaMarksBatches?.(accountId, result.data.chatId);
      if (batches?.ok) setMarksBatches(batches.data);
    }
    if (result.data.marksPlanProposalId) {
      const proposals = await window.tendo.listPaMarksPlanProposals?.(accountId, result.data.chatId);
      if (proposals?.ok) setMarksPlanProposals(proposals.data);
    }
    if (result.data.attachmentRequestId) {
      const requests = await window.tendo.listPaAttachmentRequests?.(accountId, result.data.chatId);
      if (requests?.ok) setAttachmentRequests(requests.data);
    }
    if (result.data.followUpProposalId) {
      const proposals = await window.tendo.listPaFollowUpProposals?.(accountId, result.data.chatId);
      if (proposals?.ok) setFollowUpProposals(proposals.data);
    }
    if (result.data.gradeSettingsProposalId) {
      const proposals = await window.tendo.listPaGradeSettingsProposals?.(accountId, result.data.chatId);
      if (proposals?.ok) setGradeSettingsProposals(proposals.data);
    }
    if (result.data.resultLabelProposalId) {
      const proposals = await window.tendo.listPaResultLabelProposals?.(accountId, result.data.chatId);
      if (proposals?.ok) setResultLabelProposals(proposals.data);
    }
    if (result.data.notificationBatchId) {
      const batches = await window.tendo.listPaNotificationBatches?.(accountId, result.data.chatId);
      if (batches?.ok) setNotificationBatches(batches.data);
    }
    if (result.data.semesterProposalId) {
      const proposals = await window.tendo.listPaSemesterProposals?.(accountId, result.data.chatId);
      if (proposals?.ok) setSemesterProposals(proposals.data);
    }
    if (result.data.calendarProposalId || result.data.calendarQuestion) {
      const proposals = await window.tendo.listPaCalendarProposals?.(accountId, result.data.chatId);
      if (proposals?.ok) setCalendarProposals(proposals.data);
      setProposalRefresh((value) => value + 1);
    }
    setCalendarQuestion(result.data.calendarQuestion ?? null);
    setRevisionTimeQuestion(result.data.revisionTimeQuestion ?? null);
    setRevisionRetryPrompt(result.data.revisionTimeQuestion ? text : null);
    const state = await window.tendo.listPaChats(accountId);
    if (state.ok) setChats(state.data.chats);
    const reviewKey = newReviewKey(result.data);
    if (reviewKey && open && view === 'chat' && !archiveLabel) {
      setAutoReview({ key: reviewKey, chatId: result.data.chatId, secondsLeft: 5, deadlineAt: Date.now() + 5_000 });
    }
  }

  async function stopTurn() {
    if (!pendingTurn || pendingTurn.stage === 'stopping') return;
    resetReveal(null);
    setPendingTurn((turn) => turn ? { ...turn, stage: 'stopping', phase: 'Stopping this request', streamed: '' } : null);
    const result = await window.tendo.stopPaMessage(accountId);
    if (!result.ok && result.message !== 'No Tendo AI request is running.') setError(result.message);
  }

  async function processIncoming(kind: 'text' | 'file') {
    if (busy || kind === 'text' && !incomingText.trim()) return;
    setAutoReview(null);
    const requestId = crypto.randomUUID();
    setBusy(true); setIncomingError(null); setError(null);
    resetReveal(requestId);
    setPendingTurn({ requestId,
      text: kind === 'text' ? `Review pasted announcement:\n${incomingText.slice(0, 300)}` : 'Review selected PDF or screenshot',
      stage: 'planning', phase: kind === 'text' ? 'Reading pasted text' : 'Choose a file', streamed: '', retryLast: false });
    try {
      const result = kind === 'text'
        ? await window.tendo.processPaIncomingText(accountId, selectedChatId, incomingText, requestId)
        : await window.tendo.processPaIncomingFile(accountId, selectedChatId, requestId);
      if (!result.ok) { setIncomingError(result.message); return; }
      if (!result.data) return;
      await waitForReveal(requestId, result.data.messages.at(-1)?.role === 'assistant'
        ? result.data.messages.at(-1)?.text : undefined);
      scrollOnCompletedTurnRef.current = true;
      setSelectedChatId(result.data.chatId);
      setMessages(result.data.messages);
      if (result.data.plannerBatchId) {
        const batches = await window.tendo.listPaPlannerBatches(accountId, result.data.chatId);
        if (batches.ok) setPlannerBatches(batches.data);
      }
      const state = await window.tendo.listPaChats(accountId);
      if (state.ok) setChats(state.data.chats);
      setIncomingOpen(false);
      setIncomingText('');
      const reviewKey = newReviewKey(result.data);
      if (reviewKey && open && view === 'chat' && !archiveLabel) {
        setAutoReview({ key: reviewKey, chatId: result.data.chatId, secondsLeft: 5, deadlineAt: Date.now() + 5_000 });
      }
    } catch { setIncomingError('Tendo AI could not finish reading this source. Try again.'); }
    finally { resetReveal(null); setBusy(false); setPendingTurn(null); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  const selected = chats.find((chat) => chat.id === selectedChatId);
  const pageLabel = archiveLabel ? `${archiveLabel} archive` : `Viewing ${page[0].toUpperCase() + page.slice(1)}`;

  const failedPromptAlreadyShown = failedPrompt && messages.at(-1)?.role === 'user' && messages.at(-1)?.text === failedPrompt;
  const unreadCount = briefs.filter((brief) => !brief.readAt).length
    + followUps.filter((item) => item.state === 'delivered' && !item.readAt).length;
  const visibleFollowUps = followUps.filter((item) => item.state !== 'dismissed');

  function reviewBelongsTo(message: PaMessage, kind: NonNullable<PaMessage['actionRefs']>[number]['kind'],
    item: { id: string; createdAt: string; prompt?: string }): boolean {
    const anchored = messages.find((candidate) => candidate.actionRefs?.some((ref) => ref.kind === kind && ref.id === item.id));
    if (anchored) return anchored.id === message.id;
    const replies = messages.filter((candidate) => candidate.role === 'assistant');
    if (!replies.length) return message.id === '__unanchored__';
    if (item.prompt) {
      let matchingUserIndex = -1;
      for (let index = 0; index < messages.length; index += 1) {
        const candidate = messages[index];
        if (candidate.role === 'user' && candidate.text.trim() === item.prompt.trim()
          && (!candidate.createdAt || candidate.createdAt <= item.createdAt)) matchingUserIndex = index;
      }
      if (matchingUserIndex >= 0) {
        const reply = messages.slice(matchingUserIndex + 1).find((candidate) => candidate.role === 'assistant');
        if (reply) return reply.id === message.id;
      }
    }
    const legacyReply = replies.find((candidate) => candidate.createdAt && candidate.createdAt >= item.createdAt)
      ?? replies.at(-1);
    return legacyReply?.id === message.id;
  }

  async function reportAfterApply(sourceMessageId: string) {
    const chatId = selectedChatId;
    if (!chatId || sourceMessageId === '__unanchored__') return;
    if (reportingActionsRef.current.has(sourceMessageId)) {
      reportAgainRef.current.add(sourceMessageId);
      return;
    }
    reportingActionsRef.current.add(sourceMessageId);
    setActionReportPending(true);
    setBusy(true);
    try {
      const result = await window.tendo.reportPaAppliedAction(accountId, chatId, sourceMessageId);
      if (!result.ok && selectedChatRef.current === chatId) setError('The change result could not be added to this chat. Your Apply result remains in its review card.');
      else if (result.ok && result.data.ready && selectedChatRef.current === chatId) {
        followReplyRef.current = true;
        scrollOnCompletedTurnRef.current = true;
        setMessages(result.data.messages);
      }
    } catch {
      if (selectedChatRef.current === chatId) setError('The change result could not be added to this chat. Your Apply result remains in its review card.');
    } finally {
      reportingActionsRef.current.delete(sourceMessageId);
      if (reportAgainRef.current.delete(sourceMessageId)) void reportAfterApply(sourceMessageId);
      else { setActionReportPending(false); setBusy(false); }
    }
  }

  function reviewCardsFor(message: PaMessage) {
    if (!open || !selectedChatId || archiveLabel || message.role !== 'assistant') return null;
    const autoCard = (key: string, content: ReactNode) => <PaReviewExecutionContext.Provider key={key} value={(text) => {
      if (text) followReplyRef.current = true;
      setActionExecution(text);
    }}>
      <TendoAiAutoReview
      disabled={busy}
      secondsLeft={autoReview?.key === key && autoReview.chatId === selectedChatId ? autoReview.secondsLeft : null}
      onOpened={() => setAutoReview((current) => current?.key === key ? null : current)}>
      {content}
      </TendoAiAutoReview>
    </PaReviewExecutionContext.Provider>;
    const belongs = (kind: NonNullable<PaMessage['actionRefs']>[number]['kind'], item: { id: string; createdAt: string; prompt?: string }) =>
      reviewBelongsTo(message, kind, item);
    const plannerRef = message.actionRefs?.find((ref) => ref.kind === 'plannerBatch');
    const calendarRef = message.actionRefs?.find((ref) => ref.kind === 'calendarProposal');
    const combinedPlanner = plannerBatches.find((item) => item.id === plannerRef?.id);
    const combinedCalendar = calendarProposals.find((item) => item.id === calendarRef?.id);
    const combinedPair = combinedPlanner && combinedCalendar ? { planner: combinedPlanner, calendar: combinedCalendar } : null;
    const combined = combinedPair && combinedPair.planner.state !== 'dismissed'
      && combinedPair.calendar.state !== 'dismissed' ? combinedPair : null;
    const combinedDiscarded = Boolean(combinedPair?.planner.state === 'dismissed' && combinedPair.calendar.state === 'dismissed');
    const discardedCards: Array<{ key: string; label: string; superseded: boolean }> = [];
    function addDiscarded<T extends { id: string; state: string; createdAt: string; prompt?: string; supersededBy?: string }>(
      kind: PaActionKind, label: string, items: T[], excludeId?: string,
    ) {
      for (const item of items) {
        if (item.state === 'dismissed' && item.id !== excludeId && belongs(kind, item)) {
          discardedCards.push({ key: `${kind}:${item.id}`, label, superseded: Boolean(item.supersededBy) });
        }
      }
    }
    if (combinedDiscarded) discardedCards.push({ key: `combined:${combinedPair!.planner.id}:${combinedPair!.calendar.id}`,
      label: 'Planner and Calendar changes',
      superseded: Boolean(combinedPair!.planner.supersededBy || combinedPair!.calendar.supersededBy) });
    addDiscarded('revisionBatch', 'Revision plan', revisionBatches);
    addDiscarded('plannerBatch', 'Planner changes', plannerBatches, combinedDiscarded ? combinedPair?.planner.id : undefined);
    addDiscarded('calendarProposal', 'Calendar change', calendarProposals, combinedDiscarded ? combinedPair?.calendar.id : undefined);
    addDiscarded('marksBatch', 'Marks changes', marksBatches);
    addDiscarded('marksPlanProposal', 'Marks plan', marksPlanProposals);
    addDiscarded('attachmentRequest', 'File attachment', attachmentRequests);
    addDiscarded('followUpProposal', 'Follow-up', followUpProposals);
    addDiscarded('gradeSettingsProposal', 'Marks baseline change', gradeSettingsProposals);
    addDiscarded('resultLabelProposal', 'Result label change', resultLabelProposals);
    addDiscarded('notificationBatch', 'Notification settings', notificationBatches);
    addDiscarded('semesterProposal', 'Semester closure', semesterProposals);
    return <div className="pa-message-reviews">
      {discardedCards.map((item) => <section className="pa-revision-summary is-discarded" key={item.key}>
        <strong>{item.label} {item.superseded ? 'superseded' : 'discarded'}</strong>
        <p>{item.superseded ? 'A newer preview replaced this one. Nothing was saved from this preview.' : 'No changes were made.'}</p>
      </section>)}
      {combined && !combinedDiscarded && autoCard(`combined:${combined.planner.id}:${combined.calendar.id}`, <TendoAiCombinedReview
        accountId={accountId} initialPlanner={combined.planner} initialCalendar={combined.calendar}
        onPlannerUpdated={(updated) => { setPlannerBatches((current) => current.map((item) => item.id === updated.id ? updated : item));
          if (['applied', 'partial'].includes(updated.state)) void reportAfterApply(message.id); }}
        onCalendarUpdated={(updated) => { setCalendarProposals((current) => current.map((item) => item.id === updated.id ? updated : item));
          if (updated.state === 'applied') void reportAfterApply(message.id); }}
        onCalendarApplyFailed={() => void reportAfterApply(message.id)}
        onApplied={() => onWorkspaceChanged?.()} />)}
      {visibleReviews(revisionBatches).filter((item) => belongs('revisionBatch', item)).map((batch) =>
        autoCard(`revisionBatch:${batch.id}`, <TendoAiRevisionReview accountId={accountId} initialBatch={batch}
          onUpdated={(updated) => { setRevisionBatches((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'partial'].includes(updated.state)) void reportAfterApply(message.id); }}
          onApplied={() => onWorkspaceChanged?.()}
          onOpenPlanner={(itemId) => onOpenSource({ kind: 'planner', id: itemId, label: 'Revision Session' })} />))}
      {schedulePlans.filter((item) => belongs('schedulePlan', item)).map((plan) =>
        autoCard(`schedulePlan:${plan.id}`, <TendoAiScheduleReview accountId={accountId} initialPlan={plan}
          onUpdated={(updated) => setSchedulePlans((current) => current.map((item) => item.id === updated.id ? updated : item))}
          onFinished={() => { onWorkspaceChanged?.(); void reportAfterApply(message.id); }} />))}
      {visibleReviews(plannerBatches).filter((item) => item.id !== combined?.planner.id && belongs('plannerBatch', item)).map((batch) =>
        autoCard(`plannerBatch:${batch.id}`, <TendoAiPlannerReview accountId={accountId} initialBatch={batch}
          onUpdated={(updated) => { setPlannerBatches((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'partial'].includes(updated.state)) void reportAfterApply(message.id); }}
          onApplied={() => onWorkspaceChanged?.()}
          onOpenPlanner={(itemId) => onOpenSource({ kind: 'planner', id: itemId, label: 'Planner item' })} />))}
      {visibleReviews(calendarProposals).filter((item) => item.id !== combined?.calendar.id
        && belongs('calendarProposal', item)).map((proposal) =>
        autoCard(`calendarProposal:${proposal.id}`, <TendoAiCalendarReview accountId={accountId} initialProposal={proposal}
          onUpdated={(updated) => { setCalendarProposals((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (updated.state === 'applied') void reportAfterApply(message.id); }}
          onApplyFailed={() => void reportAfterApply(message.id)} />))}
      {visibleReviews(marksBatches).filter((item) => belongs('marksBatch', item)).map((batch) =>
        autoCard(`marksBatch:${batch.id}`, <TendoAiMarksReview accountId={accountId} initialBatch={batch}
          onUpdated={(updated) => { setMarksBatches((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'partial'].includes(updated.state)) void reportAfterApply(message.id); }}
          onApplied={() => onWorkspaceChanged?.()}
          onOpenMarks={() => onOpenMarks?.()} />))}
      {visibleReviews(marksPlanProposals).filter((item) => belongs('marksPlanProposal', item)).map((proposal) =>
        autoCard(`marksPlanProposal:${proposal.id}`, <TendoAiMarksPlanReview accountId={accountId} initialProposal={proposal}
          onUpdated={(updated) => { setMarksPlanProposals((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'failed'].includes(updated.state)) void reportAfterApply(message.id); }}
          onApplied={() => onWorkspaceChanged?.()}
          onOpenMarks={() => onOpenMarks?.()} />))}
      {attachmentRequests.filter((item) => item.state === 'awaiting_file' && belongs('attachmentRequest', item)).map((request) =>
        <TendoAiAttachmentRequest key={request.id} accountId={accountId} initialRequest={request}
          onUpdated={(updated) => setAttachmentRequests((current) => current.map((item) => item.id === updated.id ? updated : item))}
          onPrepared={(batch) => {
            setPlannerBatches((current) => [batch, ...current]);
            void window.tendo.listPaMessages(accountId, selectedChatId).then((result) => { if (result.ok) setMessages(result.data); });
          }} />)}
      {visibleReviews(followUpProposals).filter((item) => belongs('followUpProposal', item)).map((proposal) =>
        autoCard(`followUpProposal:${proposal.id}`, <TendoAiFollowUpReview accountId={accountId} initialProposal={proposal}
          onUpdated={(updated) => { setFollowUpProposals((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (updated.state === 'applied') void reportAfterApply(message.id); }}
          onApplied={() => { void window.tendo.listPaFollowUps(accountId).then((result) => { if (result.ok) setFollowUps(result.data); }); }} />))}
      {visibleReviews(gradeSettingsProposals).filter((item) => belongs('gradeSettingsProposal', item)).map((proposal) =>
        autoCard(`gradeSettingsProposal:${proposal.id}`, <TendoAiGradeSettingsReview accountId={accountId} initialProposal={proposal}
          onUpdated={(updated) => { setGradeSettingsProposals((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'failed'].includes(updated.state)) void reportAfterApply(message.id); }}
          onApplied={() => onWorkspaceChanged?.()} onOpenMarks={() => onOpenMarks?.()} />))}
      {visibleReviews(resultLabelProposals).filter((item) => belongs('resultLabelProposal', item)).map((proposal) =>
        autoCard(`resultLabelProposal:${proposal.id}`, <TendoAiResultLabelReview accountId={accountId} initialProposal={proposal}
          onUpdated={(updated) => { setResultLabelProposals((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'failed'].includes(updated.state)) void reportAfterApply(message.id); }}
          onApplied={() => onWorkspaceChanged?.()} onOpenMarks={() => onOpenMarks?.()} />))}
      {visibleReviews(notificationBatches).filter((item) => belongs('notificationBatch', item)).map((batch) =>
        autoCard(`notificationBatch:${batch.id}`, <TendoAiNotificationReview accountId={accountId} initialBatch={batch}
          onUpdated={(updated) => { setNotificationBatches((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'failed'].includes(updated.state)) void reportAfterApply(message.id); }}
          onOpenSettings={onOpenSettings} />))}
      {visibleReviews(semesterProposals).filter((item) => belongs('semesterProposal', item)).map((proposal) =>
        autoCard(`semesterProposal:${proposal.id}`, <TendoAiSemesterReview accountId={accountId} initialProposal={proposal}
          onUpdated={(updated) => { setSemesterProposals((current) => current.map((item) => item.id === updated.id ? updated : item));
            if (['applied', 'failed'].includes(updated.state)) void reportAfterApply(message.id); }}
          onApplied={() => onSemesterApplied?.()} />))}
    </div>;
  }

  return <aside className="pa-panel" aria-label="Tendo AI" hidden={!open} data-pa-saving={actionExecution !== null}>
    <header className="pa-panel-header">
      <AiMark />
      <div className="pa-panel-title"><h2><button type="button" className="pa-title-edit" aria-label={`Assistant name: ${assistantName}`} title="Double-click to rename assistant"
        disabled={busy} onDoubleClick={() => setRenaming({ kind: 'assistant' })} onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); setRenaming({ kind: 'assistant' }); }
        }}>{assistantName}</button></h2>
        {view === 'chat' && selected ? <button type="button" className="pa-chat-title-edit" title="Double-click to rename chat" aria-label={`Chat title: ${selected.title}`}
          disabled={busy} onDoubleClick={() => setRenaming({ kind: 'chat', chat: selected })} onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); setRenaming({ kind: 'chat', chat: selected }); }
          }}>{selected.title}</button> : <small>{view === 'chat' ? 'New chat' : view === 'list' ? 'Chats on this device' : 'PA inbox'}</small>}
      </div>
      <button type="button" className="pa-header-button" disabled={busy} onClick={() => { if (view === 'list') void newChat(); else { setView('list'); setDeletingId(null); } }} aria-label={view === 'list' ? 'New chat' : 'Show chats'}><HeaderIcon name={view === 'list' ? 'plus' : 'chats'} /></button>
      <button type="button" className="pa-header-button pa-inbox-button" onClick={() => setView('inbox')} aria-label={unreadCount ? `PA inbox, ${unreadCount} unread` : 'PA inbox'}><HeaderIcon name="inbox" />{unreadCount > 0 && <span className="pa-unread-count" aria-hidden="true">{unreadCount}</span>}</button>
      <button type="button" className="pa-header-button" onClick={onClose} aria-label="Close Tendo AI"><HeaderIcon name="close" /></button>
    </header>
    <div className="pa-panel-body" ref={bodyRef} onClickCapture={(event) => {
      if (autoReview && (event.target as Element).closest('button')) setAutoReview(null);
    }} onScroll={(event) => {
      const body = event.currentTarget;
      followReplyRef.current = body.scrollHeight - body.scrollTop - body.clientHeight < 80;
    }}>
      <TendoCalendarHealthWarning accountId={accountId} />
      {view === 'inbox' ? <><div className="pa-list-heading pa-inbox-heading"><h3>PA inbox</h3><div className="pa-inbox-heading-actions"><small aria-live="polite">{unreadCount} unread</small><button className="secondary-button compact" type="button" disabled={inboxReadBusy || unreadCount === 0} onClick={() => void readAllInbox()}>{inboxReadBusy ? 'Marking…' : 'Mark all as read'}</button></div></div>
        {inboxReadError && <p className="pa-error" role="alert">{inboxReadError}</p>}
        {briefs.length === 0 && visibleFollowUps.length === 0 ? <div className="pa-empty"><h3>No PA alerts yet</h3><p>Daily briefs and saved follow-ups will appear here when they are ready.</p></div> : <>
        {visibleFollowUps.map((item) => <article className="pa-inbox-item" key={item.id}><div><strong>{item.state === 'delivered' ? 'Follow-up ready' : 'Saved follow-up'}</strong><small>{item.state === 'pending' ? 'Waiting' : item.readAt ? 'Read' : 'Unread'}</small></div><p>{item.text}</p><div className="pa-inbox-actions">{item.state === 'delivered' && !item.readAt && <button className="secondary-button" type="button" disabled={inboxReadBusy} onClick={() => void readFollowUp(item.id)}>Mark read</button>}<button className="secondary-button" type="button" disabled={inboxReadBusy} onClick={() => void dismissFollowUp(item.id)}>{item.state === 'pending' ? 'Cancel' : 'Dismiss'}</button></div></article>)}
        {briefs.map((brief) => <article className="pa-inbox-item" key={brief.date}><div><strong>Daily brief · {brief.date}</strong><small>{brief.modelId}{brief.readAt ? ' · Read' : ' · Unread'}</small></div><p>{brief.text}</p>{!brief.readAt && <button className="secondary-button" type="button" disabled={inboxReadBusy} onClick={() => void readBrief(brief.date)}>Mark read</button>}</article>)}
      </>}</>
        : view === 'list' ? <><TendoAiChatList chats={chats} selectedId={selectedChatId} disabled={busy}
          onChoose={(id) => void chooseChat(id)} onRename={(chat) => setRenaming({ kind: 'chat', chat })} onDelete={setDeletingId} />
          {deletingId && <div className="pa-delete-confirm"><strong>Delete this chat?</strong><p>Its messages and chat-derived memory will be removed. Existing Planner and Calendar records stay.</p><div><button className="secondary-button danger" type="button" onClick={() => void deleteChat(deletingId)}>Delete chat</button><button className="secondary-button" type="button" onClick={() => setDeletingId(null)}>Cancel</button></div></div>}</>
          : <>
            <div className="pa-context-chip"><strong>{pageLabel}</strong><span>{archiveLabel ? 'Read only' : 'Current Profile'}</span></div>
            {!status?.hasApiKey
              ? <div className="pa-empty"><h3>Set up Tendo AI</h3><p>Add your Gemini API key in General settings. Your existing Tendo features keep working without it.</p><button className="secondary-button" type="button" onClick={onOpenSettings}>Open General settings</button></div>
              : <>
                {messages.length === 0 && !pendingTurn && !failedPrompt
                  ? <div className="pa-empty"><h3>Start a conversation</h3><p>Ask about your courses, deadlines, or plans.</p></div>
                  : <div className="pa-message-list" aria-live="polite">
                    {messages.map((message) => <Fragment key={message.id}>
                      <article className={`pa-message ${message.role}`}>
                        <small>{message.role === 'assistant' ? assistantName : 'You'}</small><p>{message.text}</p>
                        {(message.sources?.length ?? 0) > 0 && <TendoAiSources sources={message.sources}
                          onCheckSource={async (source) => {
                            const checked = await window.tendo.checkPaSource(accountId, source);
                            return checked.ok ? checked.data : null;
                          }}
                          onOpenSource={onOpenSource} onOpenCalendar={async (source) => {
                            const calendarId = source.snapshot?.calendarId ?? source.calendarId;
                            if (!calendarId) return 'This older Calendar citation has no event link. Refresh Calendar and ask again.';
                            const link = await window.tendo.getPaGoogleEventLink(accountId, calendarId, source.id);
                            if (!link.ok) return link.message;
                            const opened = await window.tendo.openExternalUrl(link.data);
                            return opened.ok ? null : opened.message;
                          }} />}
                        {message.role === 'assistant' && message.modelId && <span className="pa-model-label">{message.modelId}</span>}
                      </article>
                      {reviewCardsFor(message)}
                    </Fragment>)}
                    {pendingTurn && <>{(!pendingTurn.retryLast || messages.at(-1)?.role !== 'user' || messages.at(-1)?.text !== pendingTurn.text)
                      && <article className="pa-message user" data-testid="pa-pending-user"><small>You</small><p>{pendingTurn.text}</p></article>}
                      <article className="pa-message assistant pa-pending-answer" aria-label="Tendo AI is responding" aria-live="off">
                        <small>{assistantName}</small>
                        {pendingTurn.streamed ? <p>{pendingTurn.streamed}<span className="pa-stream-caret" aria-hidden="true" /></p>
                          : <p className="pa-working-mark"><span className="pa-working-dots" aria-hidden="true"><i /><i /><i /></span>{pendingTurn.phase}</p>}
                        {pendingTurn.streamed && <span className="pa-model-label">{pendingTurn.phase}</span>}
                        {pendingTurn.stage !== 'planning' && pendingTurn.stage !== 'stopping'
                          && <button type="button" className="pa-stop-turn" onClick={() => void stopTurn()}>Stop</button>}
                      </article></>}
                    {(actionExecution || actionReportPending) && <article className="pa-message assistant pa-pending-answer"
                      aria-label={actionExecution ? 'Tendo AI is applying approved changes' : 'Tendo AI is checking applied changes'}>
                      <small>{assistantName}</small><p className="pa-working-mark"><span className="pa-working-dots" aria-hidden="true"><i /><i /><i /></span>{actionExecution ?? 'Checking the saved result'}</p>
                    </article>}
                    {failedPrompt && !pendingTurn && !failedPromptAlreadyShown && <article className="pa-message user" data-testid="pa-failed-user"><small>You</small><p>{failedPrompt}</p></article>}
                  </div>}
                <div className="pa-quick-actions"><button type="button" disabled={busy} onClick={() => void send('Brief me on today.')}>Brief me</button><button type="button" disabled={busy} onClick={() => void send('Catch me up on what changed since I last checked.')}>Catch me up</button></div>
                {!messages.some((message) => message.role === 'assistant') && reviewCardsFor({ id: '__unanchored__', accountId, chatId: selectedChatId ?? '',
                  role: 'assistant', text: '', modelId: null, sources: [], createdAt: '' })}
              </>}
            {open && selectedChatId && !archiveLabel && <TendoAiCalendarTimeQuestions key={selectedChatId}
              accountId={accountId} chatId={selectedChatId} question={calendarQuestion} disabled={busy}
              onWorking={(working) => { if (selectedChatRef.current === selectedChatId) setBusy(working); }}
              onCalendarPrepared={async (proposal) => {
                if (selectedChatRef.current !== proposal.chatId) return;
                setCalendarQuestion(null);
                setCalendarProposals((current) => [proposal, ...current.filter((item) => item.id !== proposal.id)]);
                const stored = await window.tendo.listPaMessages(accountId, proposal.chatId);
                if (stored.ok && selectedChatRef.current === proposal.chatId) {
                  followReplyRef.current = true; setMessages(stored.data);
                  setAutoReview({ key: `calendarProposal:${proposal.id}`, chatId: proposal.chatId,
                    secondsLeft: 5, deadlineAt: Date.now() + 5_000 });
                }
              }}
              revisionQuestion={revisionTimeQuestion} onRevisionTimeAnswered={async () => { if (revisionRetryPrompt) await send(revisionRetryPrompt, true); }} />}
          </>}
      {error && <div className="pa-error" role="alert"><span>{error}</span>{failedPrompt && <button type="button" onClick={() => void send(failedPrompt, true)} disabled={busy}>Retry this message</button>}</div>}
    </div>
    {view === 'chat' && status?.hasApiKey && <form className="pa-composer" onSubmit={submit}>
      <button type="button" className="pa-add-source" disabled={busy} onClick={() => { setIncomingError(null); setIncomingOpen(true); }} aria-label="Add announcement, PDF, or screenshot">+</button>
      <label className="visually-hidden" htmlFor="pa-message-draft">Ask Tendo AI</label><textarea id="pa-message-draft" ref={composerRef} rows={1} value={draft}
        onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }} placeholder="Ask about your day or a task…" disabled={busy} />
      <button type="submit" disabled={busy || !draft.trim()} aria-label="Send message">{busy ? '…' : '↑'}</button></form>}
    {open && incomingOpen && <Dialog className="editor-dialog wide pa-incoming-dialog" titleId="pa-incoming-title"
      descriptionId="pa-incoming-description" onClose={() => { if (!busy) setIncomingOpen(false); }} closeOnBackdrop={!busy} closeOnEscape={!busy}>
      <button type="button" className="dialog-close" aria-label="Close" disabled={busy} onClick={() => setIncomingOpen(false)}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-incoming-title">Review incoming information</h2>
      <p id="pa-incoming-description" className="form-intro">Paste an academic notice or choose one PDF or screenshot under 8 MB. Tendo sends only this source to your Gemini API for review. File contents are not stored in Tendo Cloud.</p>
      <label className="pa-incoming-paste"><strong>Paste notice</strong>
        <textarea value={incomingText} onChange={(event) => setIncomingText(event.target.value)} maxLength={20_000}
          placeholder="Paste the announcement or assignment instructions here…" disabled={busy} /></label>
      <div className="pa-incoming-actions">
        <button type="button" className="primary-button" disabled={busy || !incomingText.trim()}
          onClick={() => void processIncoming('text')}>{busy ? 'Reading…' : 'Review pasted text'}</button>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void processIncoming('file')}>Choose PDF or screenshot</button>
      </div>
      {incomingError && <p role="alert" className="pa-error">{incomingError}</p>}
    </Dialog>}
    {open && renaming && <TendoAiRenameDialog key={`${accountId}:${renaming.kind === 'chat' ? renaming.chat.id : 'assistant'}`}
      accountId={accountId} assistantName={assistantName} chat={renaming.kind === 'chat' ? renaming.chat : undefined}
      onClose={() => setRenaming(null)} onChatSaved={(state) => setChats(state.chats)}
      onAssistantSaved={(preferences) => setAssistantName(preferences.assistantName)} />}
  </aside>;
}
