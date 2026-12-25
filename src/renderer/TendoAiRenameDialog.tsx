import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PaChat, PaChatState, PaPreferences } from '../shared/pa';
import { Dialog } from './Dialog';

export function TendoAiRenameDialog({ accountId, chat, assistantName, onClose, onChatSaved, onAssistantSaved }: {
  accountId: string; chat?: PaChat; assistantName: string; onClose: () => void;
  onChatSaved: (state: PaChatState) => void; onAssistantSaved: (preferences: PaPreferences) => void;
}) {
  const [name, setName] = useState(chat?.title ?? assistantName);
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; input.current?.focus(); input.current?.select();
    return () => { alive.current = false; generation.current += 1; };
  }, []);

  async function suggest() {
    if (!chat || suggesting || busy) return;
    const version = ++generation.current;
    setSuggesting(true); setError(null); setFeedback(null);
    try {
      const result = await window.tendo.suggestPaChatTitle(accountId, chat.id);
      if (!alive.current) return;
      if (version !== generation.current) { setFeedback('Your edit was kept. Click the sparkle button again for another suggestion.'); return; }
      if (!result.ok) { setError(result.message); return; }
      setName(result.data.title); setFeedback('Suggested name. Edit it or choose Save.');
      input.current?.focus();
    } catch { if (alive.current && version === generation.current) setError('A name could not be suggested. You can still enter your own.'); }
    finally { if (alive.current) setSuggesting(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    const value = name.trim();
    if (!value || value.length > (chat ? 60 : 40)) { setError(`Enter a name of 1–${chat ? 60 : 40} characters.`); return; }
    ++generation.current; setBusy(true); setError(null);
    try {
      if (chat) {
        const result = await window.tendo.renamePaChat(accountId, chat.id, value, chat.titleRevision ?? '');
        if (!alive.current) return;
        if (!result.ok) { setError(result.message); return; }
        onChatSaved(result.data);
      } else {
        const result = await window.tendo.renamePaAssistant(accountId, value);
        if (!alive.current) return;
        if (!result.ok) { setError(result.message); return; }
        onAssistantSaved(result.data);
      }
      onClose();
    } catch { if (alive.current) setError('The name could not be saved. Try again.'); }
    finally { if (alive.current) setBusy(false); }
  }

  return <Dialog className="editor-dialog pa-rename-dialog" titleId="pa-rename-title" onClose={onClose}>
    <button className="dialog-close" aria-label="Close rename" onClick={onClose}>×</button>
    <h2 id="pa-rename-title">Rename {chat ? 'chat' : 'assistant'}</h2>
    <form onSubmit={(event) => void save(event)}>
      <label htmlFor="pa-rename-field">{chat ? 'Chat name' : 'Assistant name for this Profile'}</label>
      <div className="pa-rename-field">
        <input ref={input} id="pa-rename-field" value={name} maxLength={chat ? 60 : 40} disabled={busy}
          autoComplete="off" onChange={(event) => { ++generation.current; setName(event.target.value); setError(null); setFeedback(null); }} />
        {chat && <button type="button" className="pa-name-suggestion" aria-label="Suggest chat name" title="Suggest chat name"
          aria-busy={suggesting} disabled={busy || suggesting} onClick={() => void suggest()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3L12 3Z"/><path d="M20 2v4M18 4h4"/></svg>
        </button>}
      </div>
      <div className="pa-rename-feedback" aria-live="polite">{suggesting ? 'Suggesting a name…' : feedback}</div>
      {error && <p className="pa-settings-feedback is-error" role="alert">{error}</p>}
      <div className="pa-rename-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save'}</button></div>
    </form>
  </Dialog>;
}
