import { useId, useState } from 'react';
import { Dialog } from './Dialog';

export function ConfirmationDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = 'Keep it',
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => boolean | void | Promise<boolean | void>;
  onClose: () => void;
}) {
  const generatedId = useId().replace(/:/g, '');
  const titleId = `confirmation-title-${generatedId}`;
  const descriptionId = `confirmation-description-${generatedId}`;
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    const completed = await onConfirm();
    setBusy(false);
    if (completed !== false) onClose();
  }

  return (
    <Dialog
      className="editor-dialog confirmation-dialog"
      titleId={titleId}
      descriptionId={descriptionId}
      initialFocusSelector=".confirmation-cancel"
      closeOnBackdrop={!busy}
      closeOnEscape={!busy}
      onClose={onClose}
    >
      <button className="dialog-close" type="button" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
      <h2 id={titleId}>{title}</h2>
      <p id={descriptionId}>{description}</p>
      <div className="confirmation-actions">
        <button className="secondary-button confirmation-cancel" type="button" disabled={busy} onClick={onClose}>{cancelLabel}</button>
        <button className="confirmation-confirm" type="button" disabled={busy} onClick={() => void confirm()}>{busy ? 'Removing…' : confirmLabel}</button>
      </div>
    </Dialog>
  );
}
