import {
  createElement,
  useId,
  useLayoutEffect,
  useRef,
  type FormEventHandler,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const dialogStack: string[] = [];
const backgroundState = new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>();
let bodyObserver: MutationObserver | null = null;

function isVisible(element: HTMLElement): boolean {
  const style = getComputedStyle(element);
  return !element.hidden && style.display !== 'none' && style.visibility !== 'hidden';
}

function focusableElements(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)]
    .filter((element) => !element.closest('[inert]') && element.getAttribute('aria-hidden') !== 'true' && isVisible(element));
}

function rememberAndHide(element: HTMLElement) {
  if (!backgroundState.has(element)) {
    backgroundState.set(element, { inert: Boolean(element.inert), ariaHidden: element.getAttribute('aria-hidden') });
  }
  element.inert = true;
  element.setAttribute('aria-hidden', 'true');
}

function restoreBackground() {
  backgroundState.forEach((state, element) => {
    element.inert = state.inert;
    if (state.ariaHidden === null) element.removeAttribute('aria-hidden');
    else element.setAttribute('aria-hidden', state.ariaHidden);
  });
  backgroundState.clear();
}

function syncDialogIsolation() {
  const topId = dialogStack.at(-1);
  if (!topId) {
    bodyObserver?.disconnect();
    bodyObserver = null;
    restoreBackground();
    return;
  }

  [...document.body.children].forEach((child) => {
    if (!(child instanceof HTMLElement)) return;
    const dialogId = child.dataset.tendoDialogLayer;
    if (dialogId) {
      const isTop = dialogId === topId;
      child.inert = !isTop;
      if (isTop) child.removeAttribute('aria-hidden');
      else child.setAttribute('aria-hidden', 'true');
      return;
    }
    if (child.dataset.dialogFocusPortal !== undefined) return;
    rememberAndHide(child);
  });

  if (!bodyObserver) {
    bodyObserver = new MutationObserver(syncDialogIsolation);
    bodyObserver.observe(document.body, { childList: true });
  }
}

function registerDialog(id: string) {
  dialogStack.push(id);
  syncDialogIsolation();
}

function unregisterDialog(id: string) {
  const index = dialogStack.lastIndexOf(id);
  if (index >= 0) dialogStack.splice(index, 1);
  syncDialogIsolation();
}

function isTopDialog(id: string): boolean {
  return dialogStack.at(-1) === id;
}

export function Dialog({
  as = 'section',
  children,
  className,
  backdropClassName = 'dialog-backdrop',
  titleId,
  descriptionId,
  ariaLabel,
  initialFocusSelector,
  closeOnBackdrop = true,
  closeOnEscape = true,
  onClose,
  onSubmit,
}: {
  as?: 'section' | 'form';
  children: ReactNode;
  className: string;
  backdropClassName?: string;
  titleId?: string;
  descriptionId?: string;
  ariaLabel?: string;
  initialFocusSelector?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  onClose: () => void;
  onSubmit?: FormEventHandler<HTMLFormElement>;
}) {
  const generatedId = useId().replace(/:/g, '');
  const dialogId = `dialog-${generatedId}`;
  const panelRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    registerDialog(dialogId);

    const initial = initialFocusSelector ? panel.querySelector<HTMLElement>(initialFocusSelector) : null;
    const target = initial ?? focusableElements(panel)[0] ?? panel;
    target.focus({ preventScroll: true });

    const keepFocusInside = (event: FocusEvent) => {
      if (!isTopDialog(dialogId) || !(event.target instanceof HTMLElement)) return;
      if (panel.contains(event.target) || event.target.closest('[data-dialog-focus-portal]')) return;
      (focusableElements(panel)[0] ?? panel).focus({ preventScroll: true });
    };
    document.addEventListener('focusin', keepFocusInside);

    return () => {
      document.removeEventListener('focusin', keepFocusInside);
      unregisterDialog(dialogId);
      const returnTarget = returnFocusRef.current;
      requestAnimationFrame(() => {
        if (returnTarget?.isConnected && !returnTarget.closest('[inert]')) returnTarget.focus({ preventScroll: true });
      });
    };
  }, [dialogId, initialFocusSelector]);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (!isTopDialog(dialogId)) return;
    if (event.key === 'Escape' && closeOnEscape && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusable = focusableElements(panel);
    if (focusable.length === 0) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const panel = createElement(as, {
    ref: panelRef,
    className,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    'aria-describedby': descriptionId,
    'aria-label': ariaLabel,
    tabIndex: -1,
    onKeyDown: handleKeyDown,
    ...(as === 'form' ? { onSubmit } : {}),
  }, children);

  return createPortal(
    <div
      className={backdropClassName}
      data-tendo-dialog-layer={dialogId}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget && isTopDialog(dialogId)) onClose();
      }}
    >
      {panel}
    </div>,
    document.body,
  );
}
