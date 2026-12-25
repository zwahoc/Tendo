import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TendoAiChatList } from '../src/renderer/TendoAiChatList';
import { TendoAiRenameDialog } from '../src/renderer/TendoAiRenameDialog';
import { TendoAiPanel } from '../src/renderer/TendoAiPanel';
import type { PaChat } from '../src/shared/pa';

const chat: PaChat = { id: 'chat-1', accountId: 'profile', title: 'Security revision', titleRevision: 'revision-1',
  createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', latestUserPrompt: 'Move session one to 8:30 PM.' };
const preferences = { assistantName: 'Jarvis', dailyBriefEnabled: true, dailyBriefTime: '08:00',
  timeZone: 'Asia/Kuala_Lumpur', updatedAt: '' };

describe('Chat organization interactions', () => {
  function api() {
    const bridge = { suggestPaChatTitle: vi.fn().mockResolvedValue({ ok: true, data: { title: 'Exam study plan' } }),
      renamePaChat: vi.fn().mockResolvedValue({ ok: true, data: { chats: [{ ...chat, title: 'My own title' }], selectedChatId: chat.id } }),
      renamePaAssistant: vi.fn().mockResolvedValue({ ok: true, data: { ...preferences, assistantName: 'Friday' } }) };
    Object.defineProperty(window, 'tendo', { configurable: true, value: bridge }); return bridge;
  }
  const dialogProps = { accountId: 'profile', assistantName: 'Jarvis', onClose: vi.fn(), onChatSaved: vi.fn(), onAssistantSaved: vi.fn() };

  it('fills an AI title without saving and allows the user to override it', async () => {
    const bridge = api();
    render(<TendoAiRenameDialog {...dialogProps} chat={chat} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest chat name' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Chat name' })).toHaveValue('Exam study plan'));
    expect(bridge.renamePaChat).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My own title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.renamePaChat).toHaveBeenCalledWith('profile', chat.id, 'My own title', 'revision-1'));
  });

  it('does not overwrite typed input with a late suggestion', async () => {
    const bridge = api(); let finish!: (result: unknown) => void;
    bridge.suggestPaChatTitle.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<TendoAiRenameDialog {...dialogProps} chat={chat} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest chat name' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Typed while waiting' } });
    await act(async () => finish({ ok: true, data: { title: 'Late title' } }));
    expect(screen.getByRole('textbox')).toHaveValue('Typed while waiting');
    expect(bridge.renamePaChat).not.toHaveBeenCalled();
  });

  it('leaves manual naming usable after suggestion failure and Cancel never saves', async () => {
    const bridge = api(); bridge.suggestPaChatTitle.mockResolvedValue({ ok: false, message: 'Quota unavailable' } as never);
    render(<TendoAiRenameDialog {...dialogProps} chat={chat} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest chat name' }));
    await screen.findByRole('alert'); expect(screen.getByRole('textbox')).toHaveValue(chat.title);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(bridge.renamePaChat).not.toHaveBeenCalled();
  });

  it('renames the Profile assistant without any AI suggestion control or API call', async () => {
    const bridge = api(); render(<TendoAiRenameDialog {...dialogProps} />);
    expect(screen.queryByRole('button', { name: 'Suggest chat name' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Friday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.renamePaAssistant).toHaveBeenCalledWith('profile', 'Friday'));
    expect(bridge.suggestPaChatTitle).not.toHaveBeenCalled();
  });

  it('shows user-only previews and unpadded month/day dates; menu actions do not select chats', async () => {
    const choose = vi.fn(), rename = vi.fn(), remove = vi.fn();
    render(<TendoAiChatList chats={[chat]} selectedId={chat.id} disabled={false} onChoose={choose} onRename={rename} onDelete={remove} />);
    expect(screen.getByText('Move session one to 8:30 PM.')).toBeInTheDocument();
    expect(screen.getByText('Oct 1')).toBeInTheDocument();
    expect(screen.queryByText('Oct 01')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Options for Security revision' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename chat' }));
    expect(rename).toHaveBeenCalledWith(chat); expect(choose).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Options for Security revision' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete chat' }));
    expect(remove).toHaveBeenCalledWith(chat.id); expect(choose).not.toHaveBeenCalled();
  });

  it('closes menus on outside click and Escape with keyboard focus restored', () => {
    render(<TendoAiChatList chats={[chat]} selectedId={null} disabled={false} onChoose={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
    const options = screen.getByRole('button', { name: 'Options for Security revision' });
    fireEvent.keyDown(options, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'Rename chat' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument(); expect(options).toHaveFocus();
    fireEvent.click(options); fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  function setupPanel(view: 'chat' | 'list') {
    const bridge = api();
    Object.assign(bridge, {
      getPaStatus: vi.fn().mockResolvedValue({ ok: true, data: { hasApiKey: false, gemmaFallbackEnabled: false } }),
      getPaPreferences: vi.fn().mockResolvedValue({ ok: true, data: preferences }),
      listPaChats: vi.fn().mockResolvedValue({ ok: true, data: { chats: [chat], selectedChatId: chat.id } }),
      listPaMessages: vi.fn().mockResolvedValue({ ok: true, data: [] }), listPaBriefs: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      listPaFollowUps: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      getPaGoogleStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false, calendars: [], lastSyncedAt: null } }),
      listPaCalendarProposals: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      createPaChat: vi.fn().mockResolvedValue({ ok: true, data: { chats: [chat], selectedChatId: null } }),
    });
    render(<TendoAiPanel accountId="profile" page="planner" archiveLabel={null} initialView={view} revision={0}
      onClose={vi.fn()} onOpenSettings={vi.fn()} onOpenSource={vi.fn()} />);
    return bridge;
  }

  it.each(['chat', 'list'] as const)('double-clicks the assistant in the %s header but a single click does nothing', async (view) => {
    setupPanel(view);
    const name = await screen.findByRole('button', { name: 'Assistant name: Jarvis' });
    fireEvent.click(name); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.doubleClick(name); expect(screen.getByRole('dialog', { name: 'Rename assistant' })).toBeInTheDocument();
  });

  it('keeps Chats on this device completely noninteractive', async () => {
    setupPanel('list');
    const subtitle = await screen.findByText('Chats on this device');
    expect(subtitle.tagName).toBe('SMALL'); expect(subtitle.closest('button')).toBeNull();
    fireEvent.click(subtitle); fireEvent.doubleClick(subtitle);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('double-clicks only a saved conversation title to rename it', async () => {
    setupPanel('chat');
    const title = await screen.findByRole('button', { name: 'Chat title: Security revision' });
    fireEvent.click(title); expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.doubleClick(title); const dialog = screen.getByRole('dialog', { name: 'Rename chat' });
    expect(within(dialog).getByRole('textbox')).toHaveValue(chat.title);
  });

  it('New chat clears the conversation without creating a placeholder list entry', async () => {
    const bridge = setupPanel('list');
    await screen.findByRole('button', { name: 'Assistant name: Jarvis' });
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    await waitFor(() => expect(bridge).toHaveProperty('createPaChat'));
    await waitFor(() => expect(screen.getByText('New chat', { selector: 'small' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Chat title:/ })).not.toBeInTheDocument();
  });
});
