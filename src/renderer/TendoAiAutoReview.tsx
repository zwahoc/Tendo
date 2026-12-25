import { useEffect, useRef, type ReactNode } from 'react';

export function TendoAiAutoReview({ secondsLeft, onOpened, disabled = false, children }: {
  secondsLeft: number | null;
  onOpened: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const button = containerRef.current?.querySelector<HTMLButtonElement>('.pa-revision-summary > button');
    if (!button) return;
    if (secondsLeft === null) {
      button.classList.remove('pa-review-counting');
      button.removeAttribute('data-countdown');
      return;
    }
    button.classList.add('pa-review-counting');
    button.dataset.countdown = String(secondsLeft);
    if (secondsLeft === 0) button.click();
  }, [secondsLeft]);

  return <div className="pa-auto-review" ref={containerRef} inert={disabled} aria-busy={disabled} onClickCapture={(event) => {
    if (secondsLeft !== null && (event.target as Element).closest('.pa-revision-summary > button')) onOpened();
  }}>
    {secondsLeft !== null && <span className="visually-hidden" role="status">
      Review opens automatically in five seconds. Select the review button to open it now.
    </span>}
    {children}
  </div>;
}
