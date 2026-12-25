import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TendoAiPanel } from '../src/renderer/TendoAiPanel';
import type { AppResult, TendoApi } from '../src/shared/contracts';
import type { PaBrief, PaFollowUp } from '../src/shared/pa';

const brief: PaBrief = { accountId: 'profile-a', date: '2026-11-02', text: 'Synthetic daily brief',
  modelId: 'test', generatedAt: '2026-11-02T00:00:00Z', readAt: null };
const reminder: PaFollowUp = { id: 'delivered', accountId: brief.accountId, text: 'Synthetic delivered reminder',
  condition: 'time', dueAt: brief.generatedAt, courseCode: null, state: 'delivered',
  createdAt: brief.generatedAt, updatedAt: brief.generatedAt, deliveredAt: brief.generatedAt, readAt: null };
const pending: PaFollowUp = { ...reminder, id: 'pending', text: 'Synthetic future reminder',
  state: 'pending', deliveredAt: null };
type InboxResult = AppResult<{ briefs: PaBrief[]; followUps: PaFollowUp[] }>;

function setup(markAll: ReturnType<typeof vi.fn>) {
  let inboxChanged!: (accountId: string) => void;
  const listBriefs = vi.fn().mockResolvedValue({ ok: true, data: [brief] });
  const api = {
    getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: false, gemmaFallbackEnabled: false } }),
    getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: { assistantName: 'Tendo AI' } }),
    listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [], selectedChatId: null } }),
    listPaBriefs: listBriefs,
    listPaFollowUps: vi.fn().mockResolvedValue({ ok: true, data: [reminder, pending] }),
    markAllPaInboxRead: markAll,
    onPaInboxChanged: vi.fn().mockImplementation((listener) => { inboxChanged = listener; return () => {}; }),
  };
  Object.defineProperty(window, 'tendo', { value: api as unknown as TendoApi, configurable: true });
  render(<TendoAiPanel accountId={brief.accountId} page="planner" archiveLabel={null} initialView="inbox"
    revision={0} onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
  return { listBriefs, listFollowUps: api.listPaFollowUps, changed: (id: string) => inboxChanged(id) };
}

describe('PA inbox bulk read control', () => {
  it('waits for persisted receipts, updates the badge and preserves a newly arrived brief', async () => {
    let resolve!: (result: InboxResult) => void;
    const markAll = vi.fn().mockReturnValue(new Promise<InboxResult>((done) => { resolve = done; }));
    const { listBriefs, changed } = setup(markAll);
    await screen.findByRole('button', { name: 'PA inbox, 2 unread' });
    expect(markAll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(markAll).toHaveBeenCalledExactlyOnceWith('profile-a');
    expect(screen.getByRole('button', { name: 'Marking…' })).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Mark read' }).every((button) => button.hasAttribute('disabled'))).toBe(true);
    expect(screen.getByText('2 unread')).toBeInTheDocument();
    const arrived = { ...brief, date: '2026-11-03', text: 'Newly arrived brief' };
    listBriefs.mockResolvedValue({ ok: true, data: [arrived, brief] });
    act(() => changed('profile-a'));
    await screen.findByText(arrived.text);
    await act(async () => resolve({ ok: true, data: { briefs: [{ ...brief, readAt: '2026-11-02T01:00:00Z' }],
      followUps: [{ ...reminder, readAt: '2026-11-02T01:00:00Z' }, pending] } }));
    expect(screen.getByRole('button', { name: 'PA inbox, 1 unread' })).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByText(arrived.text)).toBeInTheDocument();
  });

  it('disables the control when no unread items remain', async () => {
    const markAll = vi.fn().mockResolvedValue({ ok: true, data: { briefs: [{ ...brief, readAt: 'read' }],
      followUps: [{ ...reminder, readAt: 'read' }, pending] } });
    setup(markAll);
    await screen.findByRole('button', { name: 'PA inbox, 2 unread' });
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled());
    expect(screen.getByText('0 unread')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PA inbox' })).toBeInTheDocument();
  });

  it('does not overwrite a pending reminder delivered while the receipt is in flight', async () => {
    let resolve!: (result: InboxResult) => void;
    const markAll = vi.fn().mockReturnValue(new Promise<InboxResult>((done) => { resolve = done; }));
    const { listFollowUps, changed } = setup(markAll);
    await screen.findByRole('button', { name: 'PA inbox, 2 unread' });
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    const arrived: PaFollowUp = { ...pending, state: 'delivered', deliveredAt: '2026-11-02T02:00:00Z',
      updatedAt: '2026-11-02T02:00:00Z' };
    listFollowUps.mockResolvedValue({ ok: true, data: [reminder, arrived] });
    act(() => changed('profile-a'));
    await screen.findByText('3 unread');
    await act(async () => resolve({ ok: true, data: { briefs: [{ ...brief, readAt: '2026-11-02T01:00:00Z' }],
      followUps: [{ ...reminder, readAt: '2026-11-02T01:00:00Z', updatedAt: '2026-11-02T01:00:00Z' }, pending] } }));
    expect(screen.getByRole('button', { name: 'PA inbox, 1 unread' })).toBeInTheDocument();
    expect(screen.queryByText('Waiting')).not.toBeInTheDocument();
  });

  it.each(['reported', 'rejected'])('keeps unread state and enables retry after a %s failure', async (kind) => {
    const markAll = kind === 'reported'
      ? vi.fn().mockResolvedValue({ ok: false, code: 'INTERNAL', message: 'Synthetic write failed. Retry.' })
      : vi.fn().mockRejectedValue(new Error('Synthetic IPC failure'));
    setup(markAll);
    await screen.findByRole('button', { name: 'PA inbox, 2 unread' });
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Retry|Try again/);
    expect(screen.getByText('2 unread')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeEnabled();
  });
});
