import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TendoAiSources } from '../src/renderer/TendoAiSources';
import type { PaSourceRef } from '../src/shared/pa';

describe('Tendo AI Sources modal', () => {
  it('shows Calendar HTML descriptions as inert readable text without changing the saved citation', async () => {
    const description = '<p>Bring notes &amp; questions.</p><p>Room A<br>Second floor</p><script>window.bad = true</script>';
    const source: PaSourceRef = { kind: 'calendar', id: 'synthetic-event', label: 'Synthetic meeting',
      snapshot: { checkedAt: '2026-11-02T01:00:00Z', fields: [{ label: 'Details', value: description }] } };
    render(<TendoAiSources sources={[source]} onOpenSource={vi.fn()} onOpenCalendar={vi.fn()}
      onCheckSource={vi.fn().mockResolvedValue(null)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sources, 1 cited record' }));
    const details = screen.getByText('Details').nextElementSibling!;
    expect(details.textContent).toBe('Bring notes & questions.\nRoom A\nSecond floor');
    expect(details.querySelector('script, img, iframe, a')).toBeNull();
    expect(source.snapshot!.fields[0].value).toBe(description);
    await waitFor(() => expect(screen.queryByText('Checking current record…')).not.toBeInTheDocument());
  });

  it('keeps many citations behind one compact row and opens their saved snapshots', async () => {
    const sources: PaSourceRef[] = Array.from({ length: 12 }, (_, index) => ({
      kind: 'planner', id: `planner-${index}`, label: `Assignment ${index}`,
      snapshot: { checkedAt: '2026-10-01T09:00:00.000Z', fields: [
        { label: 'Due date', value: '2026-10-09' },
      ] },
    }));
    const openSource = vi.fn();
    render(<TendoAiSources sources={sources} onOpenSource={openSource} onOpenCalendar={vi.fn()}
      onCheckSource={vi.fn().mockResolvedValue({ status: 'current', checkedAt: '2026-10-01T10:00:00.000Z', fields: [] })} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Sources, 12 cited records' }));
    const dialog = screen.getByRole('dialog', { name: 'Sources for this answer' });
    expect(within(dialog).getAllByText(/Assignment \d+/)).toHaveLength(12);
    expect(within(dialog).getAllByText('2026-10-09')).toHaveLength(12);
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Open current record' })[0]);
    expect(openSource).toHaveBeenCalledWith(sources[0]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sources for this answer' })).not.toBeInTheDocument());
  });

  it('shows Calendar details and requests the exact event link', async () => {
    const source: PaSourceRef = { kind: 'calendar', id: 'event-1', label: 'Study time',
      snapshot: { calendarId: 'personal', checkedAt: '2026-10-01T09:00:00.000Z',
        fields: [{ label: 'Starts', value: '2026-10-02T10:00:00+08:00' }] } };
    const openCalendar = vi.fn().mockResolvedValue(null);
    render(<TendoAiSources sources={[source]} onOpenSource={vi.fn()} onOpenCalendar={openCalendar}
      onCheckSource={vi.fn().mockResolvedValue({ status: 'current', checkedAt: '2026-10-01T10:00:00.000Z', fields: [] })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sources, 1 cited record' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open in Google Calendar' }));
    await waitFor(() => expect(openCalendar).toHaveBeenCalledWith(source));
  });

  it('marks a changed source but keeps its original answer snapshot', async () => {
    const source: PaSourceRef = { kind: 'planner', id: 'planner-1', label: 'Report',
      snapshot: { checkedAt: '2026-10-01T09:00:00.000Z', fields: [{ label: 'Due date', value: '2026-10-09' }] } };
    render(<TendoAiSources sources={[source]} onOpenSource={vi.fn()} onOpenCalendar={vi.fn()}
      onCheckSource={vi.fn().mockResolvedValue({ status: 'changed', checkedAt: '2026-10-02T10:00:00.000Z',
        fields: [{ label: 'Due date', value: '2026-10-10' }] })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sources, 1 cited record' }));
    await waitFor(() => expect(screen.getByText('Changed since this answer')).toBeInTheDocument());
    expect(screen.getByText('2026-10-09')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open current record' })).toBeInTheDocument();
  });
});
