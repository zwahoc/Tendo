import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { PaChat } from '../shared/pa';

const chatDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
export function TendoAiChatList({ chats, selectedId, disabled, onChoose, onRename, onDelete }: {
  chats: PaChat[]; selectedId: string | null; disabled: boolean;
  onChoose: (id: string) => void; onRename: (chat: PaChat) => void; onDelete: (id: string) => void;
}) {
  const [menu, setMenu] = useState<{ chat: PaChat; position: CSSProperties } | null>(null);
  const root = useRef<HTMLDivElement>(null), popup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  function close(restore = true) { setMenu(null); if (restore) trigger.current?.focus(); }
  useEffect(() => {
    if (!menu) return;
    popup.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || popup.current?.contains(event.target) || trigger.current?.contains(event.target)) return;
      close(false);
    };
    const scroll = () => close(false);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === 'Tab') close(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', scroll); root.current?.parentElement?.addEventListener('scroll', scroll);
    const parent = root.current?.parentElement;
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', scroll); parent?.removeEventListener('scroll', scroll); };
  }, [menu]);

  function show(chat: PaChat, button: HTMLButtonElement) {
    if (menu?.chat.id === chat.id) { close(); return; }
    trigger.current = button;
    const rect = button.getBoundingClientRect();
    const width = Math.min(186, window.innerWidth - 20);
    setMenu({ chat, position: { position: 'fixed', width, left: Math.max(10, Math.min(rect.right - width, window.innerWidth - width - 10)),
      top: rect.bottom + 116 > window.innerHeight ? Math.max(10, rect.top - 116) : rect.bottom + 5 } });
  }
  return <div ref={root}>
    <div className="pa-list-heading"><h3>Chats</h3><small>{chats.length} on this device</small></div>
    {!chats.length && <p className="pa-muted">No chats yet. Use + to start one.</p>}
    {chats.map((chat) => <div key={chat.id} className={`pa-chat-row${chat.id === selectedId ? ' active' : ''}${menu?.chat.id === chat.id ? ' menu-open' : ''}`}>
      <button type="button" disabled={disabled} onClick={() => onChoose(chat.id)} className="pa-chat-open" title={chat.latestUserPrompt || chat.title}>
        <strong>{chat.title}</strong><small>{chat.latestUserPrompt || 'No submitted requests'}</small>
      </button>
      <div className="pa-chat-controls"><time dateTime={chat.updatedAt} title={new Date(chat.updatedAt).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' })}>
        {Number.isFinite(Date.parse(chat.updatedAt)) ? chatDate.format(new Date(chat.updatedAt)) : ''}</time>
        <button type="button" className="pa-chat-more" aria-label={`Options for ${chat.title}`} aria-haspopup="menu" aria-expanded={menu?.chat.id === chat.id}
          disabled={disabled} onClick={(event) => show(chat, event.currentTarget)} onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); show(chat, event.currentTarget); }
          }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button>
      </div>
    </div>)}
    {menu && createPortal(<div ref={popup} className="pa-chat-menu" role="menu" aria-label={`Chat actions for ${menu.chat.title}`} style={menu.position}
      onKeyDown={(event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }}>
      <button type="button" role="menuitem" onClick={() => { const chat = menu.chat; close(); onRename(chat); }}>Rename chat</button>
      <button type="button" role="menuitem" className="danger" onClick={() => { const id = menu.chat.id; close(); onDelete(id); }}>Delete chat</button>
    </div>, document.body)}
  </div>;
}
