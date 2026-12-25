import { useEffect, useState } from 'react';
import type { PaAttachmentRequest, PaPlannerBatch } from '../shared/pa';

export function TendoAiAttachmentRequest({ accountId, initialRequest, onUpdated, onPrepared }: {
  accountId: string;
  initialRequest: PaAttachmentRequest;
  onUpdated: (request: PaAttachmentRequest) => void;
  onPrepared: (batch: PaPlannerBatch) => void;
}) {
  const [request, setRequest] = useState(initialRequest);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setRequest(initialRequest); }, [initialRequest]);
  if (request.state !== 'awaiting_file') return null;

  async function choose() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const result = await window.tendo.choosePaAttachment(accountId, request.id);
      if (!result.ok) { setError(result.message); return; }
      if (result.data) {
        setRequest(result.data.request);
        onUpdated(result.data.request);
        onPrepared(result.data.batch);
      }
    } catch { setError('The file picker did not finish. Try choosing the file again.'); }
    finally { setBusy(false); }
  }

  return <section className="pa-revision-summary">
    <strong>Choose a file for {request.plannerItemTitle}</strong>
    <p>The file stays on this device. Other devices will see its name and source device, but cannot open it.</p>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => void choose()}>
      {busy ? 'Choosing…' : 'Choose local file'}</button>
    {error && <p role="alert" className="pa-error">{error}</p>}
  </section>;
}
