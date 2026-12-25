import { useEffect, useState, type FormEvent } from 'react';
import type { PaStatus } from '../shared/pa';
import type { PaPreferences } from '../shared/pa';

export function TendoAiSettingsPanel({ accountId }: { accountId: string }) {
  const [status, setStatus] = useState<PaStatus | null>(null);
  const [preferences, setPreferences] = useState<PaPreferences | null>(null);
  const [assistantName, setAssistantName] = useState('Tendo AI');
  const [dailyBriefEnabled, setDailyBriefEnabled] = useState(false);
  const [dailyBriefTime, setDailyBriefTime] = useState('08:00');
  const [importantChangesEnabled, setImportantChangesEnabled] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([window.tendo.getPaStatus(), window.tendo.getPaPreferences(accountId)]).then(([result, saved]) => {
      if (active) {
        if (result.ok) setStatus(result.data);
        else setFeedback({ text: result.message, error: true });
        if (saved.ok) {
          setPreferences(saved.data);
          setAssistantName(saved.data.assistantName);
          setDailyBriefEnabled(saved.data.dailyBriefEnabled);
          setDailyBriefTime(saved.data.dailyBriefTime);
          setImportantChangesEnabled(saved.data.importantChangesEnabled ?? false);
        }
      }
    });
    return () => { active = false; };
  }, [accountId]);

  async function saveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    const result = await window.tendo.savePaApiKey(key);
    setBusy(false);
    if (!result.ok) { setFeedback({ text: result.message, error: true }); return; }
    setStatus(result.data);
    setKey('');
    setFeedback({ text: 'Gemini key saved securely on this device.', error: false });
  }

  async function checkKey() {
    setBusy(true);
    setFeedback(null);
    const result = await window.tendo.checkPaApiKey();
    setBusy(false);
    setFeedback(result.ok
      ? { text: `${result.data.modelId} is ready on this device.`, error: false }
      : { text: result.message, error: true });
  }

  async function clearKey() {
    setBusy(true);
    const result = await window.tendo.clearPaApiKey();
    setBusy(false);
    if (result.ok) { setStatus(result.data); setKey(''); setFeedback({ text: 'Gemini key removed from this device.', error: false }); }
    else setFeedback({ text: result.message, error: true });
  }

  async function toggleGemma() {
    if (!status) return;
    setBusy(true);
    const result = await window.tendo.setPaGemmaFallback(!status.gemmaFallbackEnabled);
    setBusy(false);
    if (result.ok) setStatus(result.data);
    else setFeedback({ text: result.message, error: true });
  }

  async function savePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    const result = await window.tendo.savePaPreferences(accountId,
      { assistantName, dailyBriefEnabled, dailyBriefTime, importantChangesEnabled });
    setBusy(false);
    if (result.ok) { setPreferences(result.data); setFeedback({ text: 'Tendo AI preferences saved for this Profile.', error: false }); }
    else setFeedback({ text: result.message, error: true });
  }

  return <section className="general-settings-section pa-settings-section">
    <header className="settings-section-heading"><span className="eyebrow">Personal assistant</span><h3>Tendo AI</h3><p>One Gemini key works for saved Profiles on this device. Google Calendar connects separately for each Profile.</p></header>
    <form className="pa-settings-key" onSubmit={(event) => void saveKey(event)}>
      <label htmlFor="pa-api-key">Gemini API key</label>
      <input id="pa-api-key" type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} placeholder={status?.hasApiKey ? 'Saved key is hidden. Enter a new key to replace it.' : 'Paste your Google AI Studio key'} />
      <div className="pa-settings-actions">
        <button className="primary-button" type="submit" disabled={busy || !key.trim()}>{busy ? 'Working…' : status?.hasApiKey ? 'Replace key' : 'Save key'}</button>
        <button className="secondary-button" type="button" onClick={() => void checkKey()} disabled={busy || !status?.hasApiKey}>Check connection</button>
        <button className="secondary-button" type="button" onClick={() => void clearKey()} disabled={busy || !status?.hasApiKey}>Remove key</button>
      </div>
      {feedback && <p className={feedback.error ? 'pa-settings-feedback is-error' : 'pa-settings-feedback'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      <small>The key stays encrypted on this device. Tendo never syncs it to Cloud or shows it again.</small>
    </form>
    <label className="pa-settings-fallback"><input type="checkbox" checked={status?.gemmaFallbackEnabled ?? false} onChange={() => void toggleGemma()} disabled={busy || !status} /><span><strong>Use Gemma when free Gemini requests run out</strong><small>Read-only answers only. Tendo labels the model that answered.</small></span></label>
    <form className="pa-settings-preferences" onSubmit={(event) => void savePreferences(event)}>
      <label htmlFor="pa-assistant-name">Assistant name for this Profile</label>
      <input id="pa-assistant-name" type="text" maxLength={40} value={assistantName} onChange={(event) => setAssistantName(event.target.value)} disabled={!preferences || busy} />
      <label className="pa-settings-fallback"><input type="checkbox" checked={dailyBriefEnabled} onChange={(event) => setDailyBriefEnabled(event.target.checked)} disabled={!preferences || busy} /><span><strong>Prepare a daily brief</strong><small>Notify the selected Profile once a day, including after Tendo wakes.</small></span></label>
      <label htmlFor="pa-brief-time">Daily brief time, Malaysia time</label>
      <input id="pa-brief-time" type="time" value={dailyBriefTime} onChange={(event) => setDailyBriefTime(event.target.value)} disabled={!preferences || busy} />
      <label className="pa-settings-fallback"><input type="checkbox" checked={importantChangesEnabled}
        onChange={(event) => setImportantChangesEnabled(event.target.checked)} disabled={!preferences || busy} />
        <span><strong>Alert me about important exam updates</strong><small>One PA inbox alert when TARUMT first releases a venue, seating range, or Index No.</small></span></label>
      <button className="secondary-button" type="submit" disabled={!preferences || busy}>{busy ? 'Saving…' : 'Save Tendo AI preferences'}</button>
    </form>
  </section>;
}
