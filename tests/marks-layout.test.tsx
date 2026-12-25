import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MarksScreen } from '../src/renderer/MarksScreen';

describe('Compact Marks projection and baseline structure', () => {
  it('keeps two independent projection cards and groups baseline fields/footer without changing Save', async () => {
    const workspace = { courses: [], settings: { priorCgpa: 3.7947, totalEarnedCredits: 85,
      transferredCredits: 36, otherUngradedCredits: 2 }, officialResults: null };
    const saved = vi.fn().mockResolvedValue({ ok: true, data: workspace });
    Object.defineProperty(window, 'tendo', { configurable: true, value: {
      getGradeWorkspace: vi.fn().mockResolvedValue({ ok: true, data: workspace }),
      listCourses: vi.fn().mockResolvedValue({ ok: true, data: [] }), saveGradeSettings: saved,
    } });
    const view = render(<MarksScreen accountId="profile" demo={false} />);
    await screen.findByText('47 graded credits');
    expect(view.container.querySelectorAll('.gpa-summary-card')).toHaveLength(2);
    expect(view.container.querySelectorAll('.cgpa-settings-fields input')).toHaveLength(4);
    expect(view.container.querySelector('.cgpa-settings-footer button')).toBe(screen.getByRole('button', { name: 'Save baseline' }));
    expect(screen.getByRole('heading', { name: 'CGPA baseline' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Transferred credits' }), { target: { value: '100' } });
    expect(screen.getByRole('button', { name: 'Save baseline' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Excluded credits cannot exceed total earned credits.');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Transferred credits' }), { target: { value: '40' } });
    expect(screen.getByText('43 graded credits')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save baseline' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith('profile', { priorCgpa: 3.7947, totalEarnedCredits: 85,
      transferredCredits: 40, otherUngradedCredits: 2 }));
  });
});
