import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SemesterSelector, ManageSemestersDialog } from '../src/renderer/SemesterControls';
import type { SemesterWorkspace } from '../src/shared/contracts';

const current: SemesterWorkspace = { id: 'current', accountId: 'profile', label: 'Next semester', sessionKey: '202609',
  status: 'current', createdAt: '', closedAt: null, updatedAt: '' };
const old: SemesterWorkspace = { ...current, id: 'past', label: 'May 2026', sessionKey: '202605', status: 'closed', closedAt: '2026-10-30' };
describe('stable semester identifiers', () => {
  it('shows raw identifiers instead of mutable or generated names', () => {
    render(<SemesterSelector semesters={[current, old]} selectedId={null} open onOpenChange={vi.fn()} onSelect={vi.fn()} onManage={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Choose semester, 202609' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^202605\s*Read only$/ })).toBeInTheDocument();
    expect(screen.queryByText('Next semester')).not.toBeInTheDocument(); expect(screen.queryByText('May 2026')).not.toBeInTheDocument();
  });
  it('does not invent an identifier for an unassigned workspace', () => {
    render(<SemesterSelector semesters={[{ ...current, sessionKey: null }]} selectedId={null} open={false}
      onOpenChange={vi.fn()} onSelect={vi.fn()} onManage={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Choose semester, Pending identifier' })).toBeInTheDocument();
  });
  it('requires exact explicit confirmation before invoking an identifier correction', async () => {
    const save = vi.fn().mockResolvedValue(null);
    render(<ManageSemestersDialog semesters={[current]} onClose={vi.fn()} onView={vi.fn()} onCloseSemester={vi.fn()} onSetIdentifier={save} />);
    fireEvent.click(screen.getByRole('button', { name: 'Correct identifier' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Identifier' }), { target: { value: '202605' } });
    expect(screen.getByRole('button', { name: 'Save identifier' })).toBeDisabled(); expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Type CHANGE 202609 TO 202605 to confirm' }), { target: { value: 'CHANGE 202609 TO 202605' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save identifier' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(current.id, '202605', 'CHANGE 202609 TO 202605'));
  });
});
