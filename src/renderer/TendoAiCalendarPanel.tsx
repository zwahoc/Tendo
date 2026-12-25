import { useEffect, useState } from 'react';
import type { PaGoogleStatus } from '../shared/pa';

export function TendoAiCalendarPanel({ accountId }: { accountId: string }) {
  const [status, setStatus] = useState<PaGoogleStatus | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  useEffect(() => {
    let active = true;
    void window.tendo.getPaGoogleStatus(accountId).then((result) => {
      if (!active) return;
      if (result.ok) {
        setStatus(result.data);
        setSelected(result.data.calendars.filter((calendar) => calendar.selected).map((calendar) => calendar.id));
      } else setFeedback({ text: result.message, error: true });
    });
    const unsubscribe = window.tendo.onPaGoogleHealthChanged?.((changedId) => {
      if (changedId !== accountId) return;
      void window.tendo.getPaGoogleStatus(accountId).then((result) => { if (active && result.ok) setStatus(result.data); }).catch(() => {});
    });
    return () => { active = false; unsubscribe?.(); };
  }, [accountId]);

  async function connect() {
    setBusy('Connecting Google…');
    setFeedback(null);
    const result = await window.tendo.connectPaGoogle(accountId);
    setBusy(null);
    if (!result.ok) { setFeedback({ text: result.message, error: true }); return; }
    setStatus(result.data);
    setSelected(result.data.calendars.filter((calendar) => calendar.selected).map((calendar) => calendar.id));
    setFeedback({ text: 'Google Calendar connected. Choose the calendars Tendo may read.', error: false });
  }

  async function saveSelection() {
    setBusy('Saving calendars…');
    const result = await window.tendo.selectPaGoogleCalendars(accountId, selected);
    if (!result.ok) { setBusy(null); setFeedback({ text: result.message, error: true }); return; }
    setStatus(result.data);
    if (selected.length > 0) {
      const refreshed = await window.tendo.refreshPaGoogleEvents(accountId);
      setFeedback(refreshed.ok
        ? { text: 'Calendar selection saved and nearby events refreshed.', error: false }
        : { text: 'Calendar selection saved. Events could not refresh yet; try Refresh selected events.', error: true });
      const latest = await window.tendo.getPaGoogleStatus(accountId);
      if (latest.ok) setStatus(latest.data);
    } else setFeedback({ text: 'No calendars selected. Tendo AI will not use Google Calendar events.', error: false });
    setBusy(null);
  }

  async function refresh() {
    setBusy('Refreshing events…');
    const result = await window.tendo.refreshPaGoogleEvents(accountId);
    const next = await window.tendo.getPaGoogleStatus(accountId);
    setBusy(null);
    if (next.ok) setStatus(next.data);
    setFeedback(result.ok
      ? { text: `Refreshed ${result.data.length} nearby events from selected calendars.`, error: false }
      : { text: result.message, error: true });
  }

  async function disconnect() {
    setBusy('Disconnecting…');
    const result = await window.tendo.disconnectPaGoogle(accountId);
    setBusy(null);
    setConfirmDisconnect(false);
    if (!result.ok) { setFeedback({ text: result.message, error: true }); return; }
    setStatus(result.data);
    setSelected([]);
    setFeedback({ text: 'Google Calendar was disconnected on this device.', error: false });
  }

  async function reconnect() {
    setBusy('Connecting Google…'); setFeedback(null);
    try {
      const result = await window.tendo.reconnectPaGoogle(accountId);
      if (result.ok) {
        setStatus(result.data);
        setSelected(result.data.calendars.filter((calendar) => calendar.selected).map((calendar) => calendar.id));
        setFeedback({ text: result.data.health?.selectionRequired ? 'Choose your calendars after signing in.' : 'Google Calendar reconnected and selected events refreshed.', error: false });
      } else setFeedback({ text: result.message, error: true });
    } catch { setFeedback({ text: 'Google sign-in could not be completed. Try again.', error: true }); }
    finally { setBusy(null); }
  }

  return <section className="general-settings-section pa-calendar-settings-section">
    <header className="settings-section-heading"><span className="eyebrow">Optional life context</span><h3>Google Calendar</h3><p>Connect this TARUMT Profile's Google account and choose which calendars Tendo may read. Calendar changes still require your Apply click.</p></header>
    {status?.health && ['reconnect_required', 'temporarily_unavailable', 'setup_problem'].includes(status.health.state) && <div className="pa-calendar-card" role="status">
      <strong>{status.health.state === 'reconnect_required' ? 'Reconnect required' : 'Calendar unavailable'}</strong>
      <p>{status.health.message}</p>
      {status.health.state === 'reconnect_required' && <button className="primary-button" disabled={Boolean(busy)} onClick={() => void reconnect()}>{busy ?? 'Reconnect Google Calendar'}</button>}
      {status.health.state === 'setup_problem' && <button className="secondary-button" disabled={Boolean(busy)} onClick={() => void connect()}>Choose updated client JSON</button>}
    </div>}
    {!status?.connected ? <div className="pa-calendar-card"><p>Choose your own Google Desktop OAuth client JSON. Tendo opens Google sign-in in your system browser; it never asks for your Google password.</p><button className="secondary-button" type="button" onClick={() => void connect()} disabled={Boolean(busy)}>{busy ?? 'Choose client JSON and connect'}</button></div>
      : <div className="pa-calendar-card">
        <div className="pa-calendar-status"><strong>{status.health?.state === 'healthy' ? 'Connected on this device'
          : status.health?.state === 'reconnect_required' ? 'Authorization needs reconnecting'
            : status.health?.state === 'checking' ? 'Checking connection…' : 'Saved Calendar connection'}</strong>
          <small>{status.lastSyncedAt ? `Events last checked ${new Date(status.lastSyncedAt).toLocaleString()}` : 'Select calendars to begin reading events.'}</small></div>
        <div className="pa-calendar-options">{status.calendars.map((calendar) => <label key={calendar.id}>
          <input type="checkbox" checked={selected.includes(calendar.id)} onChange={() => setSelected((values) => values.includes(calendar.id) ? values.filter((id) => id !== calendar.id) : [...values, calendar.id])} />
          <span><strong>{calendar.name}</strong><small>{calendar.accessRole}</small></span></label>)}</div>
        <div className="pa-settings-actions">
          <button className="primary-button" type="button" onClick={() => void saveSelection()} disabled={Boolean(busy)}>{busy === 'Saving calendars…' ? busy : 'Save calendars'}</button>
          <button className="secondary-button" type="button" onClick={() => void refresh()} disabled={Boolean(busy) || !status.calendars.some((calendar) => calendar.selected)}>{busy === 'Refreshing events…' ? busy : 'Refresh selected events'}</button>
          <button className="secondary-button" type="button" onClick={() => setConfirmDisconnect(true)} disabled={Boolean(busy)}>Disconnect</button>
        </div>
        {confirmDisconnect && <div className="pa-delete-confirm"><strong>Disconnect Google Calendar on this device?</strong><p>This removes its local connection and event cache. Another device stays connected.</p><div><button className="secondary-button danger" type="button" onClick={() => void disconnect()}>Disconnect</button><button className="secondary-button" type="button" onClick={() => setConfirmDisconnect(false)}>Keep connected</button></div></div>}
      </div>}
    {feedback && <p className={feedback.error ? 'pa-settings-feedback is-error' : 'pa-settings-feedback'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    <p className="pa-calendar-disclosure">Google tokens and the client secret remain encrypted on this device. Tendo reads only the calendars you select. If Tendo Cloud is connected, selected event details, Calendar choices, and your busy/reminder answers sync to that workspace; OAuth credentials do not.</p>
  </section>;
}
