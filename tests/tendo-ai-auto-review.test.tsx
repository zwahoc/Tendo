import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TendoAiAutoReview } from '../src/renderer/TendoAiAutoReview';

function trigger(onClick: () => void) {
  return <section className="pa-revision-summary"><button type="button" onClick={onClick}>Review changes</button></section>;
}

describe('Tendo AI review countdown', () => {
  it('opens the real review button at zero and clears its countdown afterward', () => {
    const open = vi.fn();
    const opened = vi.fn();
    const { rerender } = render(<TendoAiAutoReview secondsLeft={5} onOpened={opened}>{trigger(open)}</TendoAiAutoReview>);
    const button = screen.getByRole('button', { name: 'Review changes' });
    expect(button).toHaveAttribute('data-countdown', '5');
    expect(open).not.toHaveBeenCalled();
    rerender(<TendoAiAutoReview secondsLeft={1} onOpened={opened}>{trigger(open)}</TendoAiAutoReview>);
    expect(button).toHaveAttribute('data-countdown', '1');
    rerender(<TendoAiAutoReview secondsLeft={0} onOpened={opened}>{trigger(open)}</TendoAiAutoReview>);
    expect(open).toHaveBeenCalledOnce();
    expect(opened).toHaveBeenCalledOnce();
    rerender(<TendoAiAutoReview secondsLeft={null} onOpened={opened}>{trigger(open)}</TendoAiAutoReview>);
    expect(button).not.toHaveAttribute('data-countdown');
  });

  it('lets the user open the review immediately and cancel the scheduled click', () => {
    const open = vi.fn();
    const opened = vi.fn();
    const { rerender } = render(<TendoAiAutoReview secondsLeft={4} onOpened={opened}>{trigger(open)}</TendoAiAutoReview>);
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
    expect(open).toHaveBeenCalledOnce();
    expect(opened).toHaveBeenCalledOnce();
    rerender(<TendoAiAutoReview secondsLeft={null} onOpened={opened}>{trigger(open)}</TendoAiAutoReview>);
    expect(screen.getByRole('button', { name: 'Review changes' })).not.toHaveAttribute('data-countdown');
  });
});
