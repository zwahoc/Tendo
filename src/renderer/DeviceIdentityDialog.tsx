import { useState, type FormEvent } from 'react';
import type { AccountSummary, DashboardData } from '../shared/contracts';
import { FormSection } from './FormSection';
import { DeviceIdentityNotice } from './DeviceIdentityNotice';

export function DeviceIdentityDialog({ account, onCompleted, onClose }: {
  account: AccountSummary;
  onCompleted: (dashboard: DashboardData) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function complete(keepGenerated: boolean, form?: HTMLFormElement) {
    const data = form ? new FormData(form) : null;
    setBusy(true);
    setError(null);
    const result = await window.tendo.completeDeviceIdentity({
      accountId: account.id,
      keepGenerated,
      deviceId: keepGenerated ? undefined : String(data?.get('deviceId') || '').trim(),
      deviceModel: keepGenerated ? undefined : String(data?.get('deviceModel') || '').trim(),
    });
    setBusy(false);
    if (result.ok) onCompleted(result.data);
    else setError(result.message);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void complete(false, event.currentTarget);
  }

  return (
    <div className="dialog-backdrop device-identity-backdrop">
      <form className="editor-dialog device-identity-dialog" onSubmit={submit} aria-labelledby="device-identity-title">
        <button className="dialog-close" type="button" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
        <span className="eyebrow">One-time account setup</span>
        <h2 id="device-identity-title">Confirm this device</h2>
        <p className="form-intro">
          <strong>{account.label}</strong> logged in successfully. Because you left both device fields blank, Tendo generated a stable fallback. Keep it, or replace it with your own values.
        </p>
        <DeviceIdentityNotice />
        <div className="guided-form">
          <FormSection step="01" title="Generated identity">
            <div className="generated-identity">
              <span><small>Generated device ID</small><strong>{account.deviceId}</strong></span>
              <span><small>Default model</small><strong>{account.deviceModel}</strong></span>
            </div>
          </FormSection>
          <FormSection step="02" title="Custom replacement" optional>
            <div className="form-grid">
              <label>
                <span>Custom device ID</span>
                <input name="deviceId" placeholder="Enter only if you want to replace it" maxLength={100} required autoFocus />
              </label>
              <label>
                <span>Custom device model</span>
                <input name="deviceModel" placeholder="e.g. iPhone 15 Pro" maxLength={100} required />
              </label>
            </div>
          </FormSection>
        </div>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <button className="primary-button full" disabled={busy} type="submit">
          {busy ? 'Updating identity…' : 'Use custom identity and log in again'}
        </button>
        <button className="secondary-button full identity-generate" disabled={busy} type="button" onClick={() => void complete(true)}>
          Keep generated identity
        </button>
        <small className="identity-note">Either choice completes this one-time prompt.</small>
      </form>
    </div>
  );
}
