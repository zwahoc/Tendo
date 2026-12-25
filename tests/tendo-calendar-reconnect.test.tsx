import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TendoCalendarReconnect } from '../src/renderer/TendoCalendarReconnect';
import type { PaGoogleStatus } from '../src/shared/pa';

const expired: PaGoogleStatus = { connected: true, calendars: [{ id: 'personal', name: 'Personal', accessRole: 'owner', selected: true }],
  lastSyncedAt: null, health: { state: 'reconnect_required', checkedAt: '2026-10-01T00:00:00Z', reason: 'authorization_rejected',
    message: 'Your Google Calendar authorization expired or was revoked. Sign in again to reconnect.' } };
const healthy: PaGoogleStatus = { ...expired, health: { state: 'healthy', checkedAt: '2026-10-01T00:00:00Z', reason: null, message: null } };
let sequence = 0;

describe('Direct Google Calendar reconnect prompt', () => {
  afterEach(() => vi.restoreAllMocks());
  function setup(status = expired) {
    const id = `reconnect-${++sequence}`;
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const api = { checkPaGoogleHealth: vi.fn().mockResolvedValue({ ok: true, data: status }),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: status }),
      onPaGoogleHealthChanged: vi.fn().mockReturnValue(() => {}),
      reconnectPaGoogle: vi.fn().mockResolvedValue({ ok: true, data: healthy }),
      cancelPaGoogleReconnect: vi.fn().mockResolvedValue({ ok: true, data: null }),
      selectPaGoogleCalendars: vi.fn().mockResolvedValue({ ok: true, data: healthy }),
      refreshPaGoogleEvents: vi.fn().mockResolvedValue({ ok: true, data: [] }), connectPaGoogle: vi.fn() };
    Object.defineProperty(window, 'tendo', { value: api, configurable: true });
    return { id, api };
  }

  it('opens once and launches saved-client OAuth in one click, without settings or a file picker', async () => {
    const { id, api } = setup();
    render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    const modal = await screen.findByRole('dialog', { name: 'Reconnect Google Calendar' });
    fireEvent.click(within(modal).getByRole('button', { name: 'Reconnect Google Calendar' }));
    await waitFor(() => expect(api.reconnectPaGoogle).toHaveBeenCalledOnce());
    expect(api.reconnectPaGoogle).toHaveBeenCalledWith(id);
    expect(api.connectPaGoogle).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Google Calendar reconnected and selected events refreshed.')).toBeInTheDocument();
  });

  it('Later leaves a reconnect action without reopening on focus or remount', async () => {
    const { id } = setup();
    const view = render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Later' }));
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    view.unmount();
    render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    await screen.findByRole('button', { name: 'Reconnect Google Calendar' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect Google Calendar' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('queues behind an existing review and behind actual saving', async () => {
    const { id } = setup();
    const existing = document.createElement('div'); existing.dataset.tendoDialogLayer = 'existing'; document.body.append(existing);
    const saving = document.createElement('div'); saving.dataset.paSaving = 'true'; document.body.append(saving);
    try {
      render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
      await screen.findByText(expired.health!.message!);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      act(() => existing.remove());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      act(() => { saving.dataset.paSaving = 'false'; });
      await screen.findByRole('dialog');
    } finally { existing.remove(); saving.remove(); }
  });

  it('does not prompt while the window lacks focus', async () => {
    const { id } = setup();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    await screen.findByText(expired.health!.message!);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    fireEvent.focus(window);
    await screen.findByRole('dialog');
  });

  it('keeps temporary errors as a retry warning rather than a reconnect prompt', async () => {
    const { id, api } = setup({ ...expired, health: { state: 'temporarily_unavailable', reason: 'network_or_timeout',
      checkedAt: null, message: 'Google Calendar could not be reached.' } });
    render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(api.checkPaGoogleHealth).toHaveBeenCalledWith(id, true));
    expect(api.reconnectPaGoogle).not.toHaveBeenCalled();
  });

  it('lets the user cancel an open OAuth flow and keeps reconnect available', async () => {
    const { id, api } = setup();
    let finish!: (result: unknown) => void;
    api.reconnectPaGoogle.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reconnect Google Calendar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel sign-in' }));
    await waitFor(() => expect(api.cancelPaGoogleReconnect).toHaveBeenCalledWith(id));
    await act(async () => { finish({ ok: false, message: 'Google sign-in was cancelled. Your existing connection was kept.' }); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reconnect Google Calendar' })).toBeInTheDocument();
  });

  it('lets a different calendar selection be confirmed in the same modal', async () => {
    const { id, api } = setup();
    api.reconnectPaGoogle.mockResolvedValue({ ok: true, data: { ...healthy, calendars: [{ id: 'new', name: 'New personal', accessRole: 'owner', selected: false }],
      health: { ...healthy.health!, selectionRequired: true } } });
    render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reconnect Google Calendar' }));
    await screen.findByRole('dialog', { name: 'Choose your calendars' });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Save calendars' }));
    await waitFor(() => expect(api.selectPaGoogleCalendars).toHaveBeenCalledWith(id, ['new']));
    expect(api.refreshPaGoogleEvents).toHaveBeenCalledWith(id);
  });

  it('ignores a late reconnect result after switching to another Profile', async () => {
    const { id, api } = setup();
    let finish!: (result: unknown) => void;
    api.reconnectPaGoogle.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const view = render(<TendoCalendarReconnect accountId={id} profileName="Alex" />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reconnect Google Calendar' }));
    api.checkPaGoogleHealth.mockResolvedValue({ ok: true, data: { ...healthy, connected: false, calendars: [],
      health: { state: 'disconnected', checkedAt: null, reason: null, message: null } } });
    view.rerender(<TendoCalendarReconnect accountId={`${id}-other`} profileName="Other" />);
    await act(async () => { finish({ ok: true, data: healthy }); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Google Calendar reconnected and selected events refreshed.')).not.toBeInTheDocument();
  });
});
