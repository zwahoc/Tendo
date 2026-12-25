import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type ToastKind = 'success' | 'info' | 'warning' | 'error';

interface ToastInput {
  message: string;
  kind?: ToastKind;
  actionLabel?: string;
  onAction?: () => void;
}

interface Toast extends ToastInput {
  id: string;
}

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);
const noToast = (_toast: ToastInput) => {};

function ToastCard({ toast, dismiss }: { toast: Toast; dismiss: (id: string) => void }) {
  const remaining = useRef(4_000);
  const started = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pause = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    remaining.current = Math.max(0, remaining.current - (Date.now() - started.current));
  }, []);

  const resume = useCallback(() => {
    if (timer.current || remaining.current <= 0) return;
    started.current = Date.now();
    timer.current = setTimeout(() => dismiss(toast.id), remaining.current);
  }, [dismiss, toast.id]);

  useEffect(() => {
    resume();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [resume]);

  return (
    <div
      className={`tendo-toast kind-${toast.kind ?? 'info'}`}
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocusCapture={pause}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) resume(); }}
    >
      <span>{toast.message}</span>
      {toast.actionLabel && toast.onAction && (
        <button type="button" onClick={() => { toast.onAction?.(); dismiss(toast.id); }}>{toast.actionLabel}</button>
      )}
      <button className="tendo-toast-close" type="button" onClick={() => dismiss(toast.id)} aria-label="Dismiss notification">×</button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: string) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);
  const show = useCallback((toast: ToastInput) => {
    setToasts((current) => [...current.slice(-3), { ...toast, id: crypto.randomUUID() }]);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="tendo-toast-stack" role="status" aria-live="polite" aria-atomic="false">
        {toasts.map((toast) => <ToastCard key={toast.id} toast={toast} dismiss={dismiss} />)}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext) ?? noToast;
}
