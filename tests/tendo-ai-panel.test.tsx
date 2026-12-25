import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TendoAiPanel } from '../src/renderer/TendoAiPanel';
import { TendoAiCalendarTimeQuestions } from '../src/renderer/TendoAiCalendarTimeQuestions';
import { TendoAiCombinedReview } from '../src/renderer/TendoAiCombinedReview';
import { TendoAiCalendarReview } from '../src/renderer/TendoAiCalendarReview';
import { TendoAiAttachmentRequest } from '../src/renderer/TendoAiAttachmentRequest';
import { TendoAiFollowUpReview } from '../src/renderer/TendoAiFollowUpReview';
import { TendoAiSettingsPanel } from '../src/renderer/TendoAiSettingsPanel';
import { TendoAiGradeSettingsReview } from '../src/renderer/TendoAiGradeSettingsReview';
import { TendoAiResultLabelReview } from '../src/renderer/TendoAiResultLabelReview';
import { TendoAiPlannerReview } from '../src/renderer/TendoAiPlannerReview';
import { TendoAiMarksReview } from '../src/renderer/TendoAiMarksReview';
import { TendoAiMarksPlanReview } from '../src/renderer/TendoAiMarksPlanReview';
import { TendoAiNotificationReview } from '../src/renderer/TendoAiNotificationReview';
import { TendoAiSemesterReview } from '../src/renderer/TendoAiSemesterReview';
import type { GradeCoursePlan, PlannerItem, TendoApi } from '../src/shared/contracts';
import type { PaAttachmentRequest, PaCalendarProposal, PaFollowUp, PaFollowUpProposal, PaGradeSettingsProposal, PaMarksBatch, PaMarksPlanProposal, PaNotificationBatch, PaPlannerBatch, PaResultLabelProposal, PaRevisionBatch, PaSemesterProposal } from '../src/shared/pa';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../src/shared/reminder-preferences';

describe('Tendo AI panel', () => {
  it('shows the resolved deletion scope and guest choice in the Calendar modal without a write before Apply', async () => {
    const proposal: PaCalendarProposal = { id: 'delete-1', accountId: 'account-1', chatId: 'chat-1', kind: 'delete',
      calendarId: 'primary', eventId: 'selected', title: 'Study', startsAt: '2026-10-03T09:00:00+08:00',
      endsAt: '2026-10-03T10:00:00+08:00', previousStartsAt: null, previousEndsAt: null, expectedEtag: 'etag-1',
      sourcePlannerItemId: null, sourcePlannerUpdatedAt: null, createdAt: '2026-10-01T00:00:00Z',
      expiresAt: '2026-10-01T00:15:00Z', state: 'pending', appliedEventId: null,
      deletion: { scope: 'following', targetId: 'parent', selectedEtag: 'etag-instance', originalStartsAt: '2026-10-03T09:00:00+08:00',
        calendarName: 'Personal', sendUpdates: 'all', guestCount: 1, organizerIsSelf: true,
        beforeRecurrence: ['RRULE:FREQ=DAILY'], afterRecurrence: ['RRULE:FREQ=DAILY;UNTIL=20261003T005959Z'], exceptions: [] } };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaCalendarProposal: apply,
      refreshPaGoogleEvents: vi.fn().mockResolvedValue({ ok: true, data: [] }) } as unknown as TendoApi, configurable: true });
    render(<TendoAiCalendarReview accountId="account-1" initialProposal={proposal} onUpdated={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review Calendar change' }));
    expect(screen.getByRole('dialog', { name: 'Review Calendar deletion' })).toBeInTheDocument();
    expect(screen.getByText('This occurrence and all following occurrences')).toBeInTheDocument();
    expect(screen.getByText('Ask Google to notify invited guests')).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply deletion' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', proposal.id));
  });

  it('confirms Google deletion before Planner removal and retries only the incomplete local part', async () => {
    const before: PlannerItem = { id: 'session-1', accountId: 'account-1', type: 'assignment', title: 'Study',
      courseCode: null, dueDate: '2026-10-03', dueTime: '09:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [], createdAt: '', updatedAt: '' };
    const batch: PaPlannerBatch = { id: 'planner-1', accountId: 'account-1', chatId: 'chat-1', semesterId: 'semester-1',
      prompt: 'Delete both', createdAt: '', state: 'pending', items: [{ id: 'item-1', kind: 'remove', before, after: null,
        evictedPin: null, selected: true, state: 'pending', error: null }] };
    const proposal: PaCalendarProposal = { id: 'delete-1', accountId: 'account-1', chatId: 'chat-1', kind: 'delete',
      calendarId: 'primary', eventId: 'event-1', title: 'Study', startsAt: '2026-10-03T09:00:00+08:00',
      endsAt: '2026-10-03T10:00:00+08:00', previousStartsAt: null, previousEndsAt: null, expectedEtag: 'etag-1',
      sourcePlannerItemId: null, sourcePlannerUpdatedAt: null, createdAt: '', expiresAt: '', state: 'pending', appliedEventId: null,
      deletion: { scope: 'single', targetId: 'event-1', selectedEtag: 'etag-1', originalStartsAt: '2026-10-03T09:00:00+08:00',
        calendarName: 'Personal', sendUpdates: 'none', guestCount: 0, organizerIsSelf: true, beforeRecurrence: [], afterRecurrence: null, exceptions: [] } };
    const order: string[] = [];
    const applyCalendar = vi.fn().mockImplementation(async () => { order.push('google'); return { ok: true, data: { ...proposal, state: 'applied' } }; });
    const applyPlanner = vi.fn().mockImplementationOnce(async () => { order.push('planner'); return { ok: true, data: { ...batch, state: 'partial' } }; })
      .mockImplementationOnce(async () => { order.push('planner'); return { ok: true, data: { ...batch, state: 'applied' } }; });
    Object.defineProperty(window, 'tendo', { value: { applyPaCalendarProposal: applyCalendar, applyPaPlannerBatch: applyPlanner,
      refreshPaGoogleEvents: vi.fn().mockResolvedValue({ ok: true, data: [] }) } as unknown as TendoApi, configurable: true });
    render(<TendoAiCombinedReview accountId="account-1" initialPlanner={batch} initialCalendar={proposal}
      onPlannerUpdated={vi.fn()} onCalendarUpdated={vi.fn()} onApplied={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review both changes' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'DELETE 1 PLANNER ITEM' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply both changes' }));
    await waitFor(() => expect(order).toEqual(['google', 'planner']));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Google deletion confirmed; Planner needs attention')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review both changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry Planner removal' }));
    await waitFor(() => expect(order).toEqual(['google', 'planner', 'planner']));
    expect(applyCalendar).toHaveBeenCalledOnce();
  });

  it('keeps a Calendar action behind the exact Apply review', async () => {
    const accountId = 'account-1';
    const chatId = 'chat-1';
    const proposal = { id: 'proposal-1', accountId, chatId, kind: 'create', calendarId: 'primary', eventId: 'event-1',
      title: 'Study', startsAt: '2026-09-26T10:00:00+08:00', endsAt: '2026-09-26T11:00:00+08:00',
      previousStartsAt: null, previousEndsAt: null, expectedEtag: null, sourcePlannerItemId: null, sourcePlannerUpdatedAt: null,
      createdAt: '2026-09-24T00:00:00.000Z', expiresAt: '2026-09-24T00:15:00.000Z',
      state: 'pending', appliedEventId: null } as const;
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied', appliedEventId: 'event-1' } });
    const api = {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Nova', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ id: chatId, accountId, title: 'Calendar plan',
        createdAt: '2026-09-24T00:00:00.000Z', updatedAt: '2026-09-24T00:00:00.000Z' }], selectedChatId: chatId } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: true, calendars: [
        { id: 'primary', name: 'Personal', accessRole: 'owner', selected: true }], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [proposal] }),
      applyPaCalendarProposal: apply,
      dismissPaCalendarProposal: vi.fn(),
      refreshPaGoogleEvents: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi;
    Object.defineProperty(window, 'tendo', { value: api, configurable: true });
    render(<TendoAiPanel accountId={accountId} page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Nova' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Review Calendar change' })).toBeInTheDocument();
    expect(screen.queryByText('Find study time for a Planner item')).not.toBeInTheDocument();
    expect(screen.queryByText('Create or move a Calendar event')).not.toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Review Calendar change' }));
    expect(screen.getByRole('dialog', { name: 'Review Calendar creation' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply Calendar change' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith(accountId, proposal.id));
  });

  it('counts down on a new Review button, then opens its modal without applying', async () => {
    const chatId = 'chat-1';
    const batch = { id: 'batch-1', accountId: 'account-1', chatId, semesterId: 'semester-1',
      prompt: 'Change Planner', createdAt: '2026-09-27T00:00:00Z', state: 'pending', items: [] } as PaPlannerBatch;
    const apply = vi.fn();
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ id: chatId, accountId: 'account-1',
        title: 'Planner', createdAt: batch.createdAt, updatedAt: batch.createdAt }], selectedChatId: chatId } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaPlannerBatches: vi.fn().mockResolvedValue({ ok: true, data: [batch] }),
      sendPaMessage: vi.fn().mockResolvedValue({ ok: true, data: { chatId, plannerBatchId: batch.id,
        modelId: 'gemini-3.5-flash-lite', messages: [
          { id: 'user-1', accountId: 'account-1', chatId, role: 'user', text: 'Change Planner',
            sources: [], modelId: null, createdAt: batch.createdAt },
          { id: 'reply-1', accountId: 'account-1', chatId, role: 'assistant', text: 'Planner change ready.',
            sources: [], modelId: 'gemini-3.5-flash-lite', createdAt: batch.createdAt,
            actionRefs: [{ kind: 'plannerBatch', id: batch.id }] },
        ] } }),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      applyPaPlannerBatch: apply,
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    vi.useFakeTimers();
    try {
      fireEvent.change(composer, { target: { value: 'Change Planner' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
      await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
      expect(screen.getByRole('button', { name: /Review Planner changes/ })).toHaveAttribute('data-countdown', '5');
      expect(screen.queryByRole('dialog', { name: 'Review Planner changes' })).not.toBeInTheDocument();
      await act(async () => { vi.advanceTimersByTime(4_000); await Promise.resolve(); });
      expect(screen.queryByRole('dialog', { name: 'Review Planner changes' })).not.toBeInTheDocument();
      await act(async () => { vi.advanceTimersByTime(1_000); await Promise.resolve(); });
      expect(screen.getByRole('dialog', { name: 'Review Planner changes' })).toBeInTheDocument();
      expect(apply).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('asks whether an uncertain event takes up time before preparing a Calendar change', async () => {
    const question = { kind: 'time_clarification' as const,
      event: { calendarId: 'personal', eventId: 'reminder', summary: 'Project catch-up',
        startsAt: '2026-09-26T10:00:00+08:00', endsAt: '2026-09-26T11:00:00+08:00' },
      draft: { kind: 'create' as const, calendarId: 'personal', title: 'Study',
        startsAt: '2026-09-26T10:00:00+08:00', endsAt: '2026-09-26T11:00:00+08:00' } };
    const proposal = { id: 'proposal-2', kind: 'create', accountId: 'account-1', chatId: 'chat-1',
      calendarId: 'personal', eventId: 'abc', title: 'Study', startsAt: question.draft.startsAt,
      endsAt: question.draft.endsAt, previousStartsAt: null, previousEndsAt: null, expectedEtag: null,
      sourcePlannerItemId: null, sourcePlannerUpdatedAt: null, createdAt: '2026-09-24T00:00:00Z',
      expiresAt: '2026-09-24T00:15:00Z', state: 'pending', appliedEventId: null };
    const answer = vi.fn().mockResolvedValue({ ok: true, data: null });
    const propose = vi.fn().mockResolvedValue({ ok: true, data: proposal });
    Object.defineProperty(window, 'tendo', { value: {
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: true,
        calendars: [{ id: 'personal', name: 'Personal', selected: true, accessRole: 'owner' }], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      answerPaCalendarTime: answer, proposePaCalendarAction: propose,
    } as unknown as TendoApi, configurable: true });
    const onPrepared = vi.fn().mockResolvedValue(undefined);
    render(<TendoAiCalendarTimeQuestions accountId="account-1" chatId="chat-1" question={question} onCalendarPrepared={onPrepared} />);
    expect(await screen.findByText('Before changing your Calendar')).toBeInTheDocument();
    expect(propose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Just a reminder' }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith('account-1', question.event, 'reminder'));
    await waitFor(() => expect(propose).toHaveBeenCalledWith('account-1', 'chat-1', question.draft));
    await waitFor(() => expect(onPrepared).toHaveBeenCalledWith(proposal));
    expect(screen.queryByRole('button', { name: 'Apply change' })).not.toBeInTheDocument();
  });

  it('shows a sent prompt immediately, streams real progress, and blocks another send', async () => {
    let finish!: (value: unknown) => void;
    let progress!: (event: { requestId: string; phase: 'writing'; text: string; delta: string }) => void;
    const sendPaMessage = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockImplementation((listener) => { progress = listener; return () => {}; }),
      sendPaMessage,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    fireEvent.change(composer, { target: { value: 'What is due next?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(screen.getByText('What is due next?')).toBeInTheDocument();
    expect(screen.getByText('Reading Tendo records')).toBeInTheDocument();
    expect(composer).toBeDisabled();
    const requestId = sendPaMessage.mock.calls[0][4];
    progress({ requestId, phase: 'writing', text: 'Writing response', delta: 'One deadline' });
    expect(await screen.findByText('One deadline')).toBeInTheDocument();
    progress({ requestId, phase: 'writing', text: 'Writing response', delta: '' });
    await waitFor(() => expect(screen.queryByText('One deadline')).not.toBeInTheDocument());
    progress({ requestId, phase: 'writing', text: 'Writing response', delta: 'One deadline' });
    finish({ ok: true, data: { chatId: 'chat-1', messages: [
      { id: 'user-1', role: 'user', text: 'What is due next?', sources: [], modelId: null },
      { id: 'reply-1', role: 'assistant', text: 'One deadline', sources: [], modelId: 'gemini-3.5-flash-lite' },
    ], modelId: 'gemini-3.5-flash-lite' } });
    await waitFor(() => expect(composer).not.toBeDisabled());
    expect(screen.getAllByText('What is due next?')).toHaveLength(1);
  });

  it('offers Stop during an answer and keeps the prompt available for Retry', async () => {
    let finish!: (value: unknown) => void;
    const stopPaMessage = vi.fn().mockResolvedValue({ ok: true, data: null });
    const sendPaMessage = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}), sendPaMessage, stopPaMessage,
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    fireEvent.change(composer, { target: { value: 'Brief me on today.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(stopPaMessage).toHaveBeenCalledWith('account-1'));
    expect(screen.getByText('Stopping this request')).toBeInTheDocument();
    await act(async () => finish({ ok: false, code: 'VALIDATION',
      message: 'Tendo AI stopped this request. Retry the message when you are ready.' }));
    expect(await screen.findByRole('button', { name: 'Retry this message' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
  });

  it('wraps a long draft in a growing textbox while keeping Add on the left', async () => {
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    expect(composer.tagName).toBe('TEXTAREA');
    const form = composer.closest('form')!;
    expect(form.querySelectorAll('button')[0]).toHaveAttribute('aria-label', 'Add announcement, PDF, or screenshot');
    expect(form.querySelectorAll('button')[1]).toHaveAttribute('aria-label', 'Send message');
    Object.defineProperty(composer, 'scrollHeight', { configurable: true, value: 112 });
    fireEvent.change(composer, { target: { value: 'Please plan two revision sessions around my existing timetable.' } });
    expect(composer).toHaveStyle({ height: '112px' });
    Object.defineProperty(composer, 'scrollHeight', { configurable: true, value: 220 });
    fireEvent.change(composer, { target: { value: 'Please plan two revision sessions around my existing timetable, my classes, and all the personal appointments that take up time.' } });
    expect(composer).toHaveStyle({ height: '152px', overflowY: 'auto' });
  });

  it('reveals a large streamed chunk over time before unlocking the composer', async () => {
    let finish!: (value: unknown) => void;
    let progress!: (event: { requestId: string; phase: 'writing'; text: string; delta: string }) => void;
    const sendPaMessage = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockImplementation((listener) => { progress = listener; return () => {}; }),
      sendPaMessage,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    fireEvent.change(composer, { target: { value: 'Brief me on my next exam.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    const answer = 'You have two exams next week. '.repeat(12).trim();
    const requestId = sendPaMessage.mock.calls[0][4];
    vi.useFakeTimers();
    try {
      act(() => progress({ requestId, phase: 'writing', text: 'Writing response', delta: answer }));
      expect(screen.queryByText(answer)).not.toBeInTheDocument();
      expect(screen.getByRole('article', { name: 'Tendo AI is responding' }).textContent).toContain('You have');
      await act(async () => { finish({ ok: true, data: { chatId: 'chat-1', messages: [
        { id: 'user-1', role: 'user', text: 'Brief me on my next exam.', sources: [], modelId: null },
        { id: 'reply-1', role: 'assistant', text: answer, sources: [], modelId: 'gemini-3.5-flash-lite' },
      ], modelId: 'gemini-3.5-flash-lite' } }); await Promise.resolve(); });
      expect(composer).toBeDisabled();
      await act(async () => { vi.advanceTimersByTime(3_000); await Promise.resolve(); });
      expect(screen.getByText(answer)).toBeInTheDocument();
      expect(composer).not.toBeDisabled();
    } finally { vi.useRealTimers(); }
  });

  it('paces several small chunks that arrive before the next paint', async () => {
    let finish!: (value: unknown) => void;
    let progress!: (event: { requestId: string; phase: 'writing'; text: string; delta: string }) => void;
    const sendPaMessage = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockImplementation((listener) => { progress = listener; return () => {}; }),
      sendPaMessage,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    fireEvent.change(composer, { target: { value: 'Brief me.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    const requestId = sendPaMessage.mock.calls[0][4];
    vi.useFakeTimers();
    try {
      act(() => {
        progress({ requestId, phase: 'writing', text: 'Writing response', delta: 'One ' });
        progress({ requestId, phase: 'writing', text: 'Writing response', delta: 'two ' });
        progress({ requestId, phase: 'writing', text: 'Writing response', delta: 'three' });
      });
      const pending = screen.getByRole('article', { name: 'Tendo AI is responding' });
      expect(pending.textContent).toContain('One ');
      expect(pending.textContent).not.toContain('One two three');
      await act(async () => { vi.advanceTimersByTime(90); await Promise.resolve(); });
      expect(pending.textContent).toContain('One two three');
      await act(async () => { finish({ ok: true, data: { chatId: 'chat-1', messages: [
        { id: 'user-1', role: 'user', text: 'Brief me.', sources: [], modelId: null },
        { id: 'reply-1', role: 'assistant', text: 'One two three', sources: [], modelId: 'gemini-3.5-flash-lite' },
      ], modelId: 'gemini-3.5-flash-lite' } }); await Promise.resolve(); });
      expect(composer).not.toBeDisabled();
    } finally { vi.useRealTimers(); }
  });

  it('scrolls to the finished answer even if the panel moved away while waiting', async () => {
    let finish!: (value: unknown) => void;
    const sendPaMessage = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      sendPaMessage,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    const body = screen.getByRole('complementary', { name: 'Tendo AI' }).querySelector<HTMLElement>('.pa-panel-body')!;
    Object.defineProperties(body, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 200 },
    });
    fireEvent.change(composer, { target: { value: 'What is due next?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    body.scrollTop = 0;
    fireEvent.scroll(body);
    finish({ ok: true, data: { chatId: 'chat-1', messages: [
      { id: 'user-1', role: 'user', text: 'What is due next?', sources: [], modelId: null },
      { id: 'reply-1', role: 'assistant', text: 'One deadline tomorrow.', sources: [], modelId: 'gemini-3.5-flash-lite' },
    ], modelId: 'gemini-3.5-flash-lite' } });
    expect(await screen.findByText('One deadline tomorrow.')).toBeInTheDocument();
    await waitFor(() => expect(body.scrollTop).toBe(800));
  });

  it('keeps the review card visible when it loads after the answer', async () => {
    let finish!: (value: unknown) => void;
    let finishBatch!: (value: unknown) => void;
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      sendPaMessage: vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; })),
      listPaPlannerBatches: vi.fn().mockImplementation(() => new Promise((resolve) => { finishBatch = resolve; })),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    const body = screen.getByRole('complementary', { name: 'Tendo AI' }).querySelector<HTMLElement>('.pa-panel-body')!;
    let contentHeight = 1000;
    Object.defineProperties(body, {
      scrollHeight: { configurable: true, get: () => contentHeight },
      clientHeight: { configurable: true, value: 200 },
    });
    fireEvent.change(composer, { target: { value: 'Change my Planner item' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    finish({ ok: true, data: { chatId: 'chat-1', messages: [
      { id: 'user-1', role: 'user', text: 'Change my Planner item', sources: [], modelId: null },
      { id: 'reply-1', role: 'assistant', text: 'Review the change below.', sources: [], modelId: 'gemini-3.5-flash-lite' },
    ], modelId: 'gemini-3.5-flash-lite', plannerBatchId: 'batch-1' } });
    await waitFor(() => expect(body.scrollTop).toBe(800));
    contentHeight = 1400;
    finishBatch({ ok: true, data: [{ id: 'batch-1', accountId: 'account-1', chatId: 'chat-1',
      semesterId: 'semester-1', prompt: 'Change item', createdAt: '2026-09-25T00:00:00Z',
      state: 'pending', items: [] }] });
    expect(await screen.findByRole('button', { name: 'Review Planner changes' })).toBeInTheDocument();
    await waitFor(() => expect(body.scrollTop).toBe(1200));
  });

  it('keeps the request visible through a transport failure and its retry', async () => {
    let finishRetry!: (value: unknown) => void;
    const sendPaMessage = vi.fn()
      .mockRejectedValueOnce(new Error('renderer disconnected'))
      .mockImplementationOnce(() => new Promise((resolve) => { finishRetry = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      sendPaMessage,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    fireEvent.change(composer, { target: { value: 'Plan my revision' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Tendo AI lost the connection to this request. Retry this message.')).toBeInTheDocument();
    expect(screen.getByTestId('pa-failed-user')).toHaveTextContent('Plan my revision');
    fireEvent.click(screen.getByRole('button', { name: 'Retry this message' }));
    expect(screen.getByTestId('pa-pending-user')).toHaveTextContent('Plan my revision');
    finishRetry({ ok: true, data: { chatId: 'chat-1', messages: [
      { id: 'user-1', role: 'user', text: 'Plan my revision', sources: [], modelId: null },
      { id: 'reply-1', role: 'assistant', text: 'Here is a plan.', sources: [], modelId: 'gemini-3.5-flash-lite' },
    ], modelId: 'gemini-3.5-flash-lite' } });
    await waitFor(() => expect(screen.getAllByText('Plan my revision')).toHaveLength(1));
  });

  it('keeps a pending response when the panel is closed and reopened', async () => {
    let finish!: (value: unknown) => void;
    const sendPaMessage = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      sendPaMessage,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    const renderPanel = (open: boolean) => <TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      open={open} onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />;
    const mounted = render(renderPanel(true));
    const composer = await screen.findByRole('textbox', { name: 'Ask Tendo AI' });
    fireEvent.change(composer, { target: { value: 'What is next?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    mounted.rerender(renderPanel(false));
    expect(screen.queryByRole('complementary', { name: 'Tendo AI' })).not.toBeInTheDocument();
    mounted.rerender(renderPanel(true));
    expect(screen.getByTestId('pa-pending-user')).toHaveTextContent('What is next?');
    finish({ ok: true, data: { chatId: 'chat-1', messages: [
      { id: 'user-1', role: 'user', text: 'What is next?', sources: [], modelId: null },
      { id: 'reply-1', role: 'assistant', text: 'A deadline.', sources: [], modelId: 'gemini-3.5-flash-lite' },
    ], modelId: 'gemini-3.5-flash-lite' } });
    expect(await screen.findByText('A deadline.')).toBeInTheDocument();
  });

  it('requires typed confirmation in a reviewed Planner deletion', async () => {
    const item: PlannerItem = { id: 'planner-1', accountId: 'account-1', type: 'assignment', title: 'Old task',
      courseCode: null, dueDate: '2026-10-10', dueTime: null, priority: 'none', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [], createdAt: '2026-09-20T00:00:00Z',
      updatedAt: '2026-09-20T00:00:00Z' };
    const batch: PaPlannerBatch = { id: 'batch-1', accountId: 'account-1', chatId: 'chat-1', semesterId: 'semester-1', prompt: 'Delete old task',
      createdAt: '2026-09-24T00:00:00Z', state: 'pending', items: [
        { id: 'action-1', kind: 'remove', before: item, after: null, evictedPin: null, selected: true, state: 'pending', error: null },
      ] };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...batch, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaPlannerBatch: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiPlannerReview accountId="account-1" initialBatch={batch} onUpdated={vi.fn()}
      onApplied={vi.fn()} onOpenPlanner={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review Planner changes' }));
    expect(apply).not.toHaveBeenCalled();
    const confirm = screen.getByRole('textbox');
    fireEvent.change(confirm, { target: { value: 'DELETE 1 PLANNER ITEM' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply 1 change' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', batch.id, 'DELETE 1 PLANNER ITEM'));
  });

  it('shows the exact Marks change before applying it', async () => {
    const before: GradeCoursePlan = { id: 'course-1', accountId: 'account-1', courseCode: 'BMXX1001',
      courseName: 'Example subject', creditHours: 3, targetPercent: 80, finalExamWeight: 50,
      projectedFinalPercent: null, manualGradePoint: null, componentWeightMode: 'coursework',
      components: [{ id: 'component-1', name: 'Assignment', weight: 100, score: null,
        expectedScore: null, maximum: 25, confirmed: false }],
      createdAt: '2026-09-24T00:00:00Z', updatedAt: '2026-09-24T00:00:00Z' };
    const after: GradeCoursePlan = { ...before, targetPercent: 85,
      components: [{ ...before.components[0], score: 20 }] };
    const batch: PaMarksBatch = { id: 'marks-1', accountId: 'account-1', chatId: 'chat-1',
      semesterId: 'semester-1', prompt: 'Set my target to 85 and assignment score to 20',
      createdAt: '2026-09-24T00:00:00Z', state: 'pending', items: [
        { id: 'action-1', before, after, selected: true, state: 'pending', error: null },
      ] };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...batch, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaMarksBatch: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiMarksReview accountId="account-1" initialBatch={batch} onUpdated={vi.fn()}
      onApplied={vi.fn()} onOpenMarks={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review Marks changes' }));
    expect(screen.getByText('Target')).toBeInTheDocument();
    expect(screen.getByText('85%')).toBeInTheDocument();
    expect(screen.getByText('Assignment actual')).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply 1 course plan' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', batch.id));
  });

  it('shows each changed notification setting before Apply', async () => {
    const batch: PaNotificationBatch = { id: 'alerts-1', accountId: 'account-1', chatId: 'chat-1',
      prompt: 'Turn off missing attendance alerts', createdAt: '2026-09-24T00:00:00Z',
      state: 'pending', before: DEFAULT_NOTIFICATION_PREFERENCES,
      after: { ...DEFAULT_NOTIFICATION_PREFERENCES, attendanceEnabled: false,
        attendanceMinutesBeforeEnd: [10, 0] }, error: null };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...batch, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaNotificationBatch: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiNotificationReview accountId="account-1" initialBatch={batch}
      onUpdated={vi.fn()} onOpenSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review notification settings' }));
    expect(screen.getByText('Missing attendance')).toBeInTheDocument();
    expect(screen.getByText('10 minutes before class end, At class end')).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply settings' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', batch.id));
  });

  it('shows archive counts and requires the exact semester confirmation', async () => {
    const proposal: PaSemesterProposal = { id: 'semester-proposal-1', accountId: 'account-1', chatId: 'chat-1',
      prompt: 'Close September 2026 and start January 2027', createdAt: '2026-09-25T00:00:00Z',
      state: 'pending', currentSemesterId: 'semester-1', currentLabel: 'September 2026',
      nextLabel: 'January 2027', snapshotHash: 'hash', counts: {
        courses: 3, classes: 9, plannerItems: 4, gradePlans: 2, attendanceRecords: 15, exams: 3,
      }, applyStartedAt: null, error: null };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaSemesterProposal: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiSemesterReview accountId="account-1" initialProposal={proposal}
      onUpdated={vi.fn()} onApplied={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review semester closure' }));
    expect(screen.getByText('Attendance punches')).toBeInTheDocument();
    expect(screen.getByText('15')).toBeInTheDocument();
    const confirm = screen.getByRole('textbox');
    fireEvent.change(confirm, { target: { value: 'CLOSE September' } });
    expect(screen.getByRole('button', { name: 'Close semester' })).toBeDisabled();
    fireEvent.change(confirm, { target: { value: 'CLOSE September 2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close semester' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', proposal.id, 'CLOSE September 2026'));
  });

  it('shows the course structure before creating a Marks plan', async () => {
    const after: GradeCoursePlan = { id: 'plan-1', accountId: 'account-1', courseCode: 'BMXX1002',
      courseName: 'New subject', creditHours: 3, targetPercent: 80, finalExamWeight: 50,
      projectedFinalPercent: null, manualGradePoint: null, componentWeightMode: 'coursework',
      components: [{ id: 'component-1', name: 'Assignment', weight: 100, score: null,
        expectedScore: null, maximum: null, confirmed: false }],
      createdAt: '2026-09-25T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' };
    const proposal: PaMarksPlanProposal = { id: 'proposal-1', accountId: 'account-1', chatId: 'chat-1',
      prompt: 'Create a Marks plan', createdAt: '2026-09-25T00:00:00Z', semesterId: 'semester-1',
      kind: 'create', before: null, after, state: 'pending', applyStartedAt: null, error: null };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaMarksPlanProposal: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiMarksPlanReview accountId="account-1" initialProposal={proposal}
      onUpdated={vi.fn()} onApplied={vi.fn()} onOpenMarks={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review Marks plan' }));
    expect(screen.getByText('Assignment')).toBeInTheDocument();
    expect(screen.getByText('100% of coursework · no score yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create Marks plan' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', proposal.id, ''));
  });

  it('requires typed confirmation before deleting a Marks plan', async () => {
    const before: GradeCoursePlan = { id: 'plan-1', accountId: 'account-1', courseCode: 'BMXX1001',
      courseName: 'Existing subject', creditHours: 3, targetPercent: 80, finalExamWeight: 50,
      projectedFinalPercent: null, manualGradePoint: null, componentWeightMode: 'coursework',
      components: [], createdAt: '2026-09-25T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' };
    const proposal: PaMarksPlanProposal = { id: 'proposal-2', accountId: 'account-1', chatId: 'chat-1',
      prompt: 'Delete a Marks plan', createdAt: '2026-09-25T00:00:00Z', semesterId: 'semester-1',
      kind: 'delete', before, after: null, state: 'pending', applyStartedAt: null, error: null };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaMarksPlanProposal: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiMarksPlanReview accountId="account-1" initialProposal={proposal}
      onUpdated={vi.fn()} onApplied={vi.fn()} onOpenMarks={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review Marks plan' }));
    const button = screen.getByRole('button', { name: 'Delete Marks plan' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'DELETE BMXX1001 MARKS PLAN' } });
    fireEvent.click(button);
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', proposal.id, 'DELETE BMXX1001 MARKS PLAN'));
  });

  it('opens the native file choice before preparing a Planner change', async () => {
    const request: PaAttachmentRequest = { id: 'attachment-1', accountId: 'account-1', chatId: 'chat-1',
      plannerItemId: 'item-1', plannerItemTitle: 'Example task', plannerUpdatedAt: '2026-09-25T00:00:00Z',
      createdAt: '2026-09-25T00:00:00Z', state: 'awaiting_file', plannerBatchId: null };
    const batch = { id: 'batch-1', state: 'pending', items: [] } as unknown as PaPlannerBatch;
    const choose = vi.fn().mockResolvedValue({ ok: true, data: { request: { ...request, state: 'prepared', plannerBatchId: batch.id }, batch } });
    Object.defineProperty(window, 'tendo', { value: { choosePaAttachment: choose } as unknown as TendoApi, configurable: true });
    const prepared = vi.fn();
    render(<TendoAiAttachmentRequest accountId="account-1" initialRequest={request}
      onUpdated={vi.fn()} onPrepared={prepared} />);
    expect(screen.getByText(/other devices will see its name and source device/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose local file' }));
    await waitFor(() => expect(choose).toHaveBeenCalledWith('account-1', request.id));
    await waitFor(() => expect(prepared).toHaveBeenCalledWith(batch));
  });

  it('reviews pasted incoming text through the source dialog', async () => {
    const processPaIncomingText = vi.fn().mockResolvedValue({ ok: true, data: { chatId: 'chat-1',
      messages: [
        { id: 'user-1', role: 'user', text: 'Review this announcement: A deadline moved.', sources: [], modelId: null },
        { id: 'reply-1', role: 'assistant', text: 'A deadline moved. Nothing has been saved.', sources: [], modelId: 'gemini-3.5-flash-lite' },
      ], modelId: 'gemini-3.5-flash-lite', plannerBatchId: 'batch-1',
    } });
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      processPaIncomingText,
      listPaPlannerBatches: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add announcement, PDF, or screenshot' }));
    expect(screen.getByRole('dialog', { name: 'Review incoming information' })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Paste the announcement or assignment instructions here…'),
      { target: { value: 'A deadline moved.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review pasted text' }));
    await waitFor(() => expect(processPaIncomingText).toHaveBeenCalledWith('account-1', null,
      'A deadline moved.', expect.any(String)));
    expect(await screen.findByText('A deadline moved. Nothing has been saved.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Review incoming information' })).not.toBeInTheDocument();
  });

  it('keeps a follow-up behind its exact review and Apply', async () => {
    const followUp: PaFollowUp = { id: 'followup-1', accountId: 'account-1',
      text: 'Print exam slip', condition: 'time', dueAt: '2026-09-26T12:00:00+08:00',
      courseCode: null, state: 'pending', createdAt: '2026-09-25T00:00:00Z',
      updatedAt: '2026-09-25T00:00:00Z', deliveredAt: null, readAt: null };
    const proposal: PaFollowUpProposal = { id: 'proposal-1', accountId: 'account-1', chatId: 'chat-1',
      createdAt: '2026-09-25T00:00:00Z', state: 'pending', followUp };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaFollowUpProposal: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiFollowUpReview accountId="account-1" initialProposal={proposal}
      onUpdated={vi.fn()} onApplied={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review follow-up' }));
    expect(screen.getByRole('dialog', { name: 'Remember this follow-up?' })).toHaveTextContent('Print exam slip');
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', proposal.id));
  });

  it('keeps an older saved revision card with its assistant reply after newer messages', async () => {
    const chatId = 'chat-1';
    const messages = [
      { id: 'user-1', accountId: 'account-1', chatId, role: 'user', text: 'Plan revision', modelId: null,
        sources: [], createdAt: '2026-09-25T00:00:00.000Z' },
      { id: 'reply-1', accountId: 'account-1', chatId, role: 'assistant', text: 'I prepared a revision plan.',
        modelId: 'Tendo local', sources: [], createdAt: '2026-09-25T00:00:00.002Z' },
      { id: 'user-2', accountId: 'account-1', chatId, role: 'user', text: 'Hi', modelId: null,
        sources: [], createdAt: '2026-09-25T00:01:00.000Z' },
      { id: 'reply-2', accountId: 'account-1', chatId, role: 'assistant', text: 'Hello.',
        modelId: 'gemini-3.5-flash-lite', sources: [], createdAt: '2026-09-25T00:01:01.000Z' },
    ];
    const batch = { id: 'revision-1', accountId: 'account-1', chatId, prompt: 'Plan revision',
      createdAt: '2026-09-25T00:00:00.001Z', state: 'applied', items: [] };
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ id: chatId, accountId: 'account-1', title: 'Revision',
        createdAt: messages[0].createdAt, updatedAt: messages[3].createdAt }], selectedChatId: chatId } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: messages }),
      listPaRevisionBatches: vi.fn().mockResolvedValue({ ok: true, data: [batch] }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const saved = await screen.findByText('Revision plan saved');
    expect(screen.getByRole('button', { name: 'View results' })).not.toHaveAttribute('data-countdown');
    const olderReply = screen.getByText('I prepared a revision plan.').closest('article')!;
    const newerReply = screen.getByText('Hello.').closest('article')!;
    expect(olderReply.compareDocumentPosition(saved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(saved.compareDocumentPosition(newerReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows Tendo-verified Apply progress and appends one result reply', async () => {
    const accountId = 'account-1';
    const chatId = 'chat-1';
    const before: PlannerItem = { id: 'item-1', accountId, type: 'assignment', title: 'Report',
      courseCode: null, dueDate: '2026-10-10', dueTime: '17:00', priority: 'medium', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [],
      createdAt: '2026-09-25T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' };
    const batch: PaPlannerBatch = { id: 'batch-1', accountId, chatId, semesterId: 'semester-1',
      prompt: 'Move Report', createdAt: '2026-09-25T00:00:00Z', state: 'pending', items: [{
        id: 'change-1', kind: 'save', before, after: { ...before, dueTime: '18:00' }, evictedPin: null,
        selected: true, state: 'pending', error: null,
      }] };
    const original = [
      { id: 'user-1', accountId, chatId, role: 'user', text: 'Move Report', sources: [], modelId: null,
        createdAt: '2026-09-25T00:00:00Z' },
      { id: 'reply-1', accountId, chatId, role: 'assistant', text: 'Review the proposed move.', sources: [],
        modelId: 'gemini-3.5-flash-lite', createdAt: '2026-09-25T00:00:01Z',
        actionRefs: [{ kind: 'plannerBatch', id: batch.id }] },
    ];
    let finishReport!: (value: unknown) => void;
    let finishApply!: (value: unknown) => void;
    const report = vi.fn().mockImplementation(() => new Promise((resolve) => { finishReport = resolve; }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ id: chatId, accountId,
        title: 'Report', createdAt: batch.createdAt, updatedAt: batch.createdAt }], selectedChatId: chatId } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: original }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaPlannerBatches: vi.fn().mockResolvedValue({ ok: true, data: [batch] }),
      applyPaPlannerBatch: vi.fn().mockImplementation(() => new Promise((resolve) => { finishApply = resolve; })),
      reportPaAppliedAction: report,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId={accountId} page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review Planner changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply 1 change' }));
    expect(screen.queryByRole('dialog', { name: 'Review Planner changes' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Tendo AI is applying approved changes')).toHaveTextContent('Saving 1 Planner change');
    expect(screen.getByRole('textbox', { name: 'Ask Tendo AI' })).toBeDisabled();
    expect(report).not.toHaveBeenCalled();
    finishApply({ ok: true, data: { ...batch, state: 'applied', items: [{ ...batch.items[0], state: 'applied' }] } });
    await waitFor(() => expect(report).toHaveBeenCalledWith(accountId, chatId, 'reply-1'));
    expect(screen.getByLabelText('Tendo AI is checking applied changes')).toBeInTheDocument();
    finishReport({ ok: true, data: { ready: true, messages: [...original, {
      id: 'result-1', accountId, chatId, role: 'assistant', text: 'Tendo checked the result: Report saved.',
      sources: [], modelId: 'Tendo verified', createdAt: '2026-09-25T00:00:02Z',
    }] } });
    expect(await screen.findByText('Tendo checked the result: Report saved.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByLabelText('Tendo AI is checking applied changes')).not.toBeInTheDocument());
  });

  it('applies a grouped Planner and Calendar review once and retries only the failed Calendar part', async () => {
    const before: PlannerItem = { id: 'session-1', accountId: 'account-1', type: 'assignment',
      title: 'Security revision', courseCode: 'BMXX1001', dueDate: '2026-09-26', dueTime: '18:00',
      priority: 'medium', status: 'planned', notes: '', link: null, submissionUrl: null,
      attachmentPaths: [], createdAt: '2026-09-25T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' };
    const batch: PaPlannerBatch = { id: 'batch-1', accountId: 'account-1', chatId: 'chat-1', semesterId: 'semester-1',
      prompt: 'Move both', createdAt: '2026-09-25T00:00:00Z', state: 'pending', items: [{
        id: 'change-1', kind: 'save', before, after: { ...before, dueTime: '20:30' }, evictedPin: null,
        selected: true, state: 'pending', error: null,
      }] };
    const calendar: PaCalendarProposal = { id: 'calendar-1', accountId: 'account-1', chatId: 'chat-1',
      kind: 'move', calendarId: 'primary', eventId: 'event-1', title: 'Security revision',
      startsAt: '2026-09-26T20:30:00+08:00', endsAt: '2026-09-26T21:30:00+08:00',
      previousStartsAt: '2026-09-26T18:00:00+08:00', previousEndsAt: '2026-09-26T19:00:00+08:00',
      expectedEtag: 'etag-1', sourcePlannerItemId: null, sourcePlannerUpdatedAt: null,
      createdAt: '2026-09-25T00:00:00Z', expiresAt: '2026-09-25T00:15:00Z',
      state: 'pending', appliedEventId: null };
    const applyPlanner = vi.fn().mockResolvedValue({ ok: true, data: { ...batch, state: 'applied',
      items: [{ ...batch.items[0], state: 'applied' }] } });
    const applyCalendar = vi.fn().mockResolvedValueOnce({ ok: false, code: 'CONNECTIVITY', message: 'Google is offline.' })
      .mockResolvedValueOnce({ ok: true, data: { ...calendar, state: 'applied', appliedEventId: 'event-1' } });
    Object.defineProperty(window, 'tendo', { value: {
      applyPaPlannerBatch: applyPlanner, applyPaCalendarProposal: applyCalendar,
      refreshPaGoogleEvents: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiCombinedReview accountId="account-1" initialPlanner={batch} initialCalendar={calendar}
      onPlannerUpdated={vi.fn()} onCalendarUpdated={vi.fn()} onApplied={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review both changes' }));
    expect(screen.getByRole('dialog', { name: 'Review both changes' })).toHaveTextContent('18:00 → 20:30');
    fireEvent.click(screen.getByRole('button', { name: 'Apply both changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review both changes' })).not.toBeInTheDocument());
    expect(screen.getByText('Planner saved; Calendar needs attention')).toBeInTheDocument();
    expect(screen.getByText(/Planner is saved, but the Calendar change was not confirmed/)).toBeInTheDocument();
    expect(applyPlanner).toHaveBeenCalledTimes(1);
    expect(applyCalendar).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Review both changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry Calendar change' }));
    await waitFor(() => expect(applyCalendar).toHaveBeenCalledTimes(2));
    expect(applyPlanner).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Planner and Calendar changes saved')).toBeInTheDocument();
  });

  it('restores a combined review under its original reply after reopening a chat', async () => {
    const chatId = 'chat-1';
    const messages = [
      { id: 'user-1', accountId: 'account-1', chatId, role: 'user', text: 'Move both', modelId: null,
        sources: [], createdAt: '2026-09-25T00:00:00.000Z' },
      { id: 'reply-1', accountId: 'account-1', chatId, role: 'assistant', text: 'Both changes are ready for review.',
        modelId: 'gemini-3.5-flash-lite', sources: [], createdAt: '2026-09-25T00:00:00.001Z',
        actionRefs: [{ kind: 'plannerBatch', id: 'batch-1' }, { kind: 'calendarProposal', id: 'calendar-1' }] },
      { id: 'user-2', accountId: 'account-1', chatId, role: 'user', text: 'Hi', modelId: null,
        sources: [], createdAt: '2026-09-25T00:01:00.000Z' },
      { id: 'reply-2', accountId: 'account-1', chatId, role: 'assistant', text: 'Hello.',
        modelId: 'gemini-3.5-flash-lite', sources: [], createdAt: '2026-09-25T00:01:00.001Z' },
    ];
    const batch = { id: 'batch-1', accountId: 'account-1', chatId, semesterId: 'semester-1',
      prompt: 'Move both', createdAt: '2026-09-25T00:00:00.000Z', state: 'pending', items: [] };
    const calendar = { id: 'calendar-1', accountId: 'account-1', chatId, kind: 'move', calendarId: 'primary',
      eventId: 'event-1', title: 'Study', startsAt: '2026-09-26T20:30:00+08:00',
      endsAt: '2026-09-26T21:30:00+08:00', previousStartsAt: '2026-09-26T18:00:00+08:00',
      previousEndsAt: '2026-09-26T19:00:00+08:00', expectedEtag: 'etag-1', sourcePlannerItemId: null,
      sourcePlannerUpdatedAt: null, createdAt: '2026-09-25T00:00:00.000Z',
      expiresAt: '2026-09-25T00:15:00.000Z', state: 'pending', appliedEventId: null };
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ id: chatId, accountId: 'account-1',
        title: 'Combined', createdAt: messages[0].createdAt, updatedAt: messages[3].createdAt }], selectedChatId: chatId } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: messages }),
      listPaPlannerBatches: vi.fn().mockResolvedValue({ ok: true, data: [batch] }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [calendar] }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: true, calendars: [], lastSyncedAt: null } }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const card = await screen.findByText('Planner and Calendar changes ready');
    const newerReply = screen.getByText('Hello.').closest('article')!;
    expect(card.compareDocumentPosition(newerReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Review both changes' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Review Planner changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply change' })).not.toBeInTheDocument();
  });

  it('keeps a discarded plan result below its original reply', async () => {
    const accountId = 'account-1';
    const chatId = 'chat-1';
    const createdAt = '2026-09-27T00:00:00.000Z';
    const batch = { id: 'batch-1', accountId, chatId, semesterId: 'semester-1',
      prompt: 'Plan revision', createdAt, state: 'pending', items: [] } as PaRevisionBatch;
    const dismiss = vi.fn().mockResolvedValue({ ok: true, data: { ...batch, state: 'dismissed' } });
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ id: chatId, accountId,
        title: 'Revision', createdAt, updatedAt: createdAt }], selectedChatId: chatId } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: [
        { id: 'user-1', accountId, chatId, role: 'user', text: 'Plan revision', sources: [], modelId: null, createdAt },
        { id: 'reply-1', accountId, chatId, role: 'assistant', text: 'Revision plan ready.', sources: [],
          modelId: 'gemini-3.5-flash-lite', createdAt, actionRefs: [{ kind: 'revisionBatch', id: batch.id }] },
        { id: 'user-2', accountId, chatId, role: 'user', text: 'Hello', sources: [], modelId: null, createdAt },
        { id: 'reply-2', accountId, chatId, role: 'assistant', text: 'Hello again.', sources: [],
          modelId: 'gemini-3.5-flash-lite', createdAt },
      ] }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaRevisionBatches: vi.fn().mockResolvedValue({ ok: true, data: [batch] }),
      dismissPaRevisionBatch: dismiss,
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId={accountId} page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    const oldReply = await screen.findByText('Revision plan ready.');
    fireEvent.click(await screen.findByRole('button', { name: 'Review all changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Review all changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard plan' }));
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith(accountId, batch.id));
    expect(oldReply.closest('.pa-message')?.nextElementSibling).toHaveTextContent('Revision plan discarded');
    expect(oldReply.closest('.pa-message')?.nextElementSibling).toHaveTextContent('No changes were made');
    expect(screen.getByText('Hello again.').closest('.pa-message')?.nextElementSibling).not.toHaveTextContent('Revision plan discarded');
  });

  it('counts an unread delivered follow-up in the PA inbox badge', async () => {
    const followUp: PaFollowUp = { id: 'followup-1', accountId: 'account-1',
      text: 'Print exam slip', condition: 'time', dueAt: '2026-09-25T12:00:00+08:00',
      courseCode: null, state: 'delivered', createdAt: '2026-09-24T00:00:00Z',
      updatedAt: '2026-09-25T04:00:00Z', deliveredAt: '2026-09-25T04:00:00Z', readAt: null };
    const read = vi.fn().mockResolvedValue({ ok: true, data: [{ ...followUp, readAt: '2026-09-25T04:01:00Z' }] });
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaFollowUps: vi.fn().mockResolvedValue({ ok: true, data: [followUp] }),
      markPaFollowUpRead: read,
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      onPaInboxChanged: vi.fn().mockReturnValue(() => {}),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'PA inbox, 1 unread' }));
    expect(screen.getByText('Print exam slip')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark read' }));
    await waitFor(() => expect(read).toHaveBeenCalledWith('account-1', followUp.id));
    expect(await screen.findByRole('button', { name: 'PA inbox' })).toBeInTheDocument();
  });

  it('loads a newly scheduled brief when the inbox changes without a restart', async () => {
    const accountId = 'account-1';
    const brief = { accountId, date: '2026-10-01', text: 'One exam is coming.',
      modelId: 'gemini-3.5-flash-lite', generatedAt: '2026-10-01T00:00:00.000Z', readAt: null };
    let inboxChanged!: (accountId: string) => void;
    const listPaBriefs = vi.fn().mockResolvedValue({ ok: true, data: [] });
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: true,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
      listPaBriefs,
      listPaFollowUps: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      onPaInboxChanged: vi.fn().mockImplementation((listener) => { inboxChanged = listener; return () => {}; }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId={accountId} page="planner" archiveLabel={null} initialView="inbox" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    await screen.findByText('No PA alerts yet');
    listPaBriefs.mockResolvedValue({ ok: true, data: [brief] });
    act(() => inboxChanged(accountId));
    expect(await screen.findByText('One exam is coming.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PA inbox, 1 unread' })).toBeInTheDocument();
  });

  it('saves the important-exam-change toggle for this Profile', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: {
      assistantName: 'Tendo AI', dailyBriefEnabled: false, dailyBriefTime: '08:00',
      importantChangesEnabled: true, timeZone: 'Asia/Kuala_Lumpur', updatedAt: '2026-09-25T00:00:00Z',
    } });
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: {
        assistantName: 'Tendo AI', dailyBriefEnabled: false, dailyBriefTime: '08:00',
        importantChangesEnabled: false, timeZone: 'Asia/Kuala_Lumpur', updatedAt: '',
      } }),
      savePaPreferences: save,
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiSettingsPanel accountId="account-1" />);
    const toggle = await screen.findByRole('checkbox', { name: /alert me about important exam updates/i });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Save Tendo AI preferences' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('account-1', expect.objectContaining({
      importantChangesEnabled: true,
    })));
  });

  it('shows Marks baseline values before Apply', async () => {
    const proposal: PaGradeSettingsProposal = { id: 'baseline-1', accountId: 'account-1', chatId: 'chat-1',
      semesterId: 'semester-1', createdAt: '2026-09-25T00:00:00Z', state: 'pending',
      before: { priorCgpa: 3.5, totalEarnedCredits: 60, transferredCredits: 3, otherUngradedCredits: 0 },
      after: { priorCgpa: 3.6, totalEarnedCredits: 62, transferredCredits: 3, otherUngradedCredits: 0 },
      error: null };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaGradeSettingsProposal: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiGradeSettingsReview accountId="account-1" initialProposal={proposal}
      onUpdated={vi.fn()} onApplied={vi.fn()} onOpenMarks={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review baseline' }));
    expect(screen.getByText('Prior CGPA')).toBeInTheDocument();
    expect(screen.getByText('3.6')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply baseline' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', proposal.id));
  });

  it('keeps all pending review cards available even after a fourth proposal', async () => {
    const batches: PaPlannerBatch[] = Array.from({ length: 4 }, (_, index) => ({
      id: `batch-${index}`, accountId: 'account-1', chatId: 'chat-1', semesterId: 'semester-1',
      prompt: 'Change Planner', createdAt: `2026-09-25T00:0${index}:00Z`, state: 'pending', items: [],
    }));
    Object.defineProperty(window, 'tendo', { value: {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: true, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI', dailyBriefEnabled: false,
        dailyBriefTime: '08:00', timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' } }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ id: 'chat-1', accountId: 'account-1',
        title: 'Planner changes', createdAt: '2026-09-25T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }],
        selectedChatId: 'chat-1' } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaPlannerBatches: vi.fn().mockResolvedValue({ ok: true, data: batches }),
      onPaTurnProgress: vi.fn().mockReturnValue(() => {}),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    } as unknown as TendoApi, configurable: true });
    render(<TendoAiPanel accountId="account-1" page="planner" archiveLabel={null} initialView="chat" revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Review Planner changes' })).toHaveLength(4));
    expect(screen.getAllByRole('button', { name: 'Review Planner changes' }).every((button) =>
      !button.hasAttribute('data-countdown'))).toBe(true);
  });

  it('shows the custom result-term label without editing official grades', async () => {
    const proposal: PaResultLabelProposal = { id: 'label-1', accountId: 'account-1', chatId: 'chat-1',
      semesterId: 'semester-1', session: '202605', before: '', after: 'Year 2 Semester 1',
      createdAt: '2026-09-25T00:00:00Z', state: 'pending', error: null };
    const apply = vi.fn().mockResolvedValue({ ok: true, data: { ...proposal, state: 'applied' } });
    Object.defineProperty(window, 'tendo', { value: { applyPaResultLabelProposal: apply } as unknown as TendoApi, configurable: true });
    render(<TendoAiResultLabelReview accountId="account-1" initialProposal={proposal}
      onUpdated={vi.fn()} onApplied={vi.fn()} onOpenMarks={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review result label' }));
    expect(screen.getByRole('dialog', { name: 'Name result term?' })).toHaveTextContent('Official marks and GPA stay unchanged.');
    expect(screen.getByText('Year 2 Semester 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply label' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', proposal.id));
  });
});
