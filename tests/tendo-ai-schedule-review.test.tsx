import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TendoAiScheduleReview } from '../src/renderer/TendoAiScheduleReview';
import type { PaSchedulePlan } from '../src/shared/pa';
import type { TendoApi } from '../src/shared/contracts';

function plan(mode: 'flexible' | 'recurring' = 'flexible'): PaSchedulePlan {
  const sessions = Array.from({ length: 10 }, (_, index) => {
    const date = `2026-10-${String(index + 3).padStart(2, '0')}`;
    return { id: `session-${index}`, date, startsAt: `${date}T14:00:00+08:00`, endsAt: `${date}T15:00:00+08:00`,
      selected: true, calendarEventId: `event-${index}`, seriesIndex: 0, plannerState: 'pending', error: null,
      plannerItem: { id: `session-${index}`, title: 'LeetCode', dueDate: date, dueTime: '14:00' } };
  });
  return { id: 'plan-1', accountId: 'account-1', chatId: 'chat-1', semesterId: 'semester-1', prompt: 'Plan sessions.',
    state: 'pending', createdAt: '2026-10-02T00:00:00Z', approvedAt: null, error: null, finishedAt: null, calendarChecked: true,
    intent: { mode, title: 'LeetCode', startDate: '2026-10-03', endDate: '2026-10-12', durationMinutes: 60,
      sessionsPerDay: 1, earliest: '14:00', latest: '21:00', fixedTimes: mode === 'recurring' ? ['14:00'] : [],
      excludedTimes: [], weekdays: [0, 1, 2, 3, 4, 5, 6], frequency: 'daily', interval: 1,
      planner: true, calendar: true, calendarId: 'primary', clarification: '' }, sessions, jobs: [],
  } as unknown as PaSchedulePlan;
}
describe('Schedule Plan review and queue progress', () => {
  it('pages the full plan and queues work only after exact Apply', async () => {
    const initial = plan(), apply = vi.fn().mockResolvedValue({ ok: true, data: { ...initial, state: 'queued', approvedAt: 'now' } });
    const updated = { ...initial, state: 'applied', approvedAt: 'now' };
    const finished = vi.fn();
    Object.defineProperty(window, 'tendo', { value: { applyPaSchedulePlan: apply,
      listPaSchedulePlans: vi.fn().mockResolvedValue({ ok: true, data: [updated] }) } as unknown as TendoApi, configurable: true });
    render(<TendoAiScheduleReview accountId="account-1" initialPlan={initial} onUpdated={vi.fn()} onFinished={finished} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review Schedule Plan' }));
    expect(screen.getByRole('dialog', { name: 'Review Schedule Plan' })).toBeInTheDocument();
    expect(screen.getByText('1 to 7 of 10 days')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '2026-10-12' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next days' }));
    expect(screen.getByRole('heading', { name: '2026-10-12' })).toBeInTheDocument();
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply 10 sessions' }));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('account-1', initial.id));
    await waitFor(() => expect(finished).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Schedule Plan saved')).toBeInTheDocument();
  });
  it('does not allow individual unchecked dates to silently alter a recurring series', () => {
    const initial = plan('recurring');
    render(<TendoAiScheduleReview accountId="account-1" initialPlan={initial} onUpdated={vi.fn()} onFinished={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review Schedule Plan' }));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText(/To change the repeating pattern/)).toBeInTheDocument();
  });
  it('pauses an active queue and exposes retry without undoing saved records', async () => {
    const initial = { ...plan(), state: 'running', approvedAt: 'now' } as PaSchedulePlan;
    const paused = { ...initial, state: 'paused', error: 'Paused by user.' };
    const pause = vi.fn().mockResolvedValue({ ok: true, data: paused });
    Object.defineProperty(window, 'tendo', { value: { pausePaSchedulePlan: pause,
      listPaSchedulePlans: vi.fn().mockResolvedValue({ ok: true, data: [initial] }) } as unknown as TendoApi, configurable: true });
    render(<TendoAiScheduleReview accountId="account-1" initialPlan={initial} onUpdated={vi.fn()} onFinished={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: 'Pause queue' }));
    await waitFor(() => expect(screen.getByText('Schedule queue needs attention')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'View schedule progress' }));
    expect(screen.getByRole('button', { name: 'Retry remaining work' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel remaining work' })).toBeInTheDocument();
  });
});
