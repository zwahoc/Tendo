import { useEffect, useRef, useState } from 'react';
import type { PaGoogleStatus } from '../shared/pa';
import { Dialog } from './Dialog';

// Per renderer launch, not per component mount or per page.
const promptedProfiles = new Set<string>();

export function TendoCalendarReconnect({ accountId, profileName }: { accountId: string; profileName: string }) {
  const [status, setStatus] = useState<PaGoogleStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const current = useRef(accountId);
  current.current = accountId;

  useEffect(() => {
    let active = true;
    setOpen(false); setStatus(null); setFeedback(null); setBusy(false);
    const load = async (check = false) => {
      try {
        const result = check ? await window.tendo.checkPaGoogleHealth?.(accountId)
          : await window.tendo.getPaGoogleStatus?.(accountId);
        if (active && result?.ok) {
          setStatus(result.data);
          if (result.data.health?.selectionRequired) setSelection(result.data.calendars.filter((calendar) => calendar.selected).map((calendar) => calendar.id));
        }
      } catch { /* A failed IPC must not disrupt ordinary Tendo use. */ }
    };
    void load(true);
    const unsubscribe = window.tendo.onPaGoogleHealthChanged?.((changed) => { if (changed === accountId) void load(); });
    const foreground = () => { if (!document.hidden) void load(true); };
    const requestedReconnect = (event: Event) => {
      if ((event as CustomEvent<string>).detail === accountId) { setFeedback(null); setOpen(true); }
    };
    window.addEventListener('focus', foreground);
    window.addEventListener('tendo-calendar-reconnect', requestedReconnect);
    document.addEventListener('visibilitychange', foreground);
    return () => { active = false; unsubscribe?.(); window.removeEventListener('focus', foreground); window.removeEventListener('tendo-calendar-reconnect', requestedReconnect); document.removeEventListener('visibilitychange', foreground); };
  }, [accountId]);

  const needsReconnect = status?.health?.state === 'reconnect_required';
  useEffect(() => {
    if (status?.health?.state === 'disconnected' || status?.health?.state === 'healthy' && !status.health.selectionRequired) {
      if (!busy) setOpen(false);
    }
  }, [status, busy]);
  useEffect(() => {
    if (!needsReconnect || promptedProfiles.has(accountId)) return;
    const show = () => {
      if (promptedProfiles.has(accountId)) return;
      if (document.hidden || !document.hasFocus() || document.querySelector('[data-tendo-dialog-layer], [data-pa-saving="true"]')) return;
      promptedProfiles.add(accountId); setOpen(true);
    };
    const observer = new MutationObserver(show);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-pa-saving'] });
    window.addEventListener('focus', show); document.addEventListener('visibilitychange', show); show();
    return () => { observer.disconnect(); window.removeEventListener('focus', show); document.removeEventListener('visibilitychange', show); };
  }, [accountId, needsReconnect]);

  async function reconnect() {
    if (busy) return;
    const target = accountId;
    setBusy(true); setFeedback(null);
    try {
      const result = await window.tendo.reconnectPaGoogle(target);
      if (current.current !== target) return;
      if (!result.ok) { setFeedback(result.message); return; }
      setStatus(result.data);
      if (result.data.health?.selectionRequired) {
        setSelection([]); setFeedback('Your available calendars changed. Choose which calendars Tendo may use.');
      } else { setOpen(false); setFeedback('Google Calendar reconnected and selected events refreshed.'); }
    } catch { if (current.current === target) setFeedback('Google sign-in could not be completed. You can retry or continue using Tendo.'); }
    finally { if (current.current === target) setBusy(false); }
  }

  async function saveSelection() {
    const target = accountId;
    setBusy(true);
    try {
      const saved = await window.tendo.selectPaGoogleCalendars(target, selection);
      if (current.current !== target) return;
      if (!saved.ok) { setFeedback(saved.message); return; }
      const refreshed = await window.tendo.refreshPaGoogleEvents(target);
      if (current.current !== target) return;
      if (!refreshed.ok) { setFeedback(refreshed.message); return; }
      setStatus(saved.data); setOpen(false); setFeedback('Google Calendar reconnected and selected events refreshed.');
    } catch { if (current.current === target) setFeedback('Calendar selection could not be saved. Try again.'); }
    finally { if (current.current === target) setBusy(false); }
  }

  async function close() {
    if (busy) {
      try { await window.tendo.cancelPaGoogleReconnect(accountId); }
      catch { setFeedback('Sign-in could not be cancelled yet. You can decline it in Google or wait for it to finish.'); return; }
    }
    setOpen(false);
  }

  const selectionRequired = status?.health?.selectionRequired;
  const unavailable = ['reconnect_required', 'temporarily_unavailable', 'setup_problem'].includes(status?.health?.state ?? '');
  return <>
    {(unavailable || selectionRequired || feedback) && <div className="cache-banner pa-calendar-health-banner" role="status">
      <span>{feedback ?? status?.health?.message ?? 'Choose the calendars Tendo may use after reconnection.'}</span>
      {(needsReconnect || selectionRequired) ? <button className="secondary-button compact" onClick={() => { setFeedback(null); setOpen(true); }}>
        {selectionRequired ? 'Choose calendars' : 'Reconnect Google Calendar'}</button>
        : unavailable ? <button className="secondary-button compact" onClick={() => void window.tendo.checkPaGoogleHealth(accountId, true).then((result) => { if (current.current === accountId && result.ok) { setStatus(result.data); setFeedback(null); } }).catch(() => {})}>Retry</button>
          : <button className="secondary-button compact" onClick={() => setFeedback(null)}>Dismiss</button>}
    </div>}
    {open && <Dialog className="editor-dialog pa-reconnect-dialog" titleId="pa-reconnect-title" onClose={() => void close()}>
      <button className="dialog-close" aria-label="Close" onClick={() => void close()}>×</button>
      <h2 id="pa-reconnect-title">{selectionRequired ? 'Choose your calendars' : 'Reconnect Google Calendar'}</h2>
      <p className="form-intro">{profileName} · This device</p>
      <p>{selectionRequired ? 'The calendars available after sign-in differ from your saved selection.'
        : 'Your Google authorization expired or was revoked. Sign in again to use Calendar with Tendo AI.'}</p>
      {selectionRequired && <div className="pa-calendar-options">{status?.calendars.map((calendar) => <label key={calendar.id}>
        <input type="checkbox" checked={selection.includes(calendar.id)} disabled={busy} onChange={() => setSelection((items) => items.includes(calendar.id) ? items.filter((id) => id !== calendar.id) : [...items, calendar.id])} />
        <span>{calendar.name}</span></label>)}</div>}
      <p className="pa-muted">Your Planner and Google events stay unchanged. You can keep using Tendo without reconnecting.</p>
      {feedback && <p className="pa-settings-feedback is-error" role="alert">{feedback}</p>}
      <div className="editor-actions">
        <button className="primary-button" disabled={busy} onClick={() => void (selectionRequired ? saveSelection() : reconnect())}>
          {busy ? 'Connecting Google…' : selectionRequired ? 'Save calendars' : 'Reconnect Google Calendar'}</button>
        <button className="secondary-button" onClick={() => void close()}>{busy ? 'Cancel sign-in' : 'Later'}</button>
      </div>
    </Dialog>}
  </>;
}

export function TendoCalendarHealthWarning({ accountId }: { accountId: string }) {
  const [status, setStatus] = useState<PaGoogleStatus | null>(null);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const result = await window.tendo.getPaGoogleStatus?.(accountId);
        if (active && result?.ok) setStatus(result.data);
      } catch { /* Health display must not disrupt chat. */ }
    };
    void load();
    const stop = window.tendo.onPaGoogleHealthChanged?.((id) => { if (id === accountId) void load(); });
    return () => { active = false; stop?.(); };
  }, [accountId]);
  if (!status?.health || !['reconnect_required', 'temporarily_unavailable', 'setup_problem'].includes(status.health.state)) return null;
  return <div className="pa-calendar-card" role="status"><p>{status.health.message}</p>
    {status.health.state === 'reconnect_required'
      ? <button className="secondary-button compact" onClick={() => window.dispatchEvent(new CustomEvent('tendo-calendar-reconnect', { detail: accountId }))}>Reconnect Google Calendar</button>
      : <button className="secondary-button compact" onClick={() => void window.tendo.checkPaGoogleHealth(accountId, true).catch(() => {})}>Retry Calendar connection</button>}
  </div>;
}
