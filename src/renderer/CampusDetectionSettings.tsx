import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';

export function CampusDetectionSettings({ accountId, onDisabled }: {
  accountId: string;
  onDisabled: () => void;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void window.tendo.getCampusDetection(accountId).then((result) => {
      if (!active) return;
      if (result.ok) setEnabled(result.data);
      else setError(result.message);
    }).catch(() => {
      if (active) setError('Could not read campus network settings. Reopen settings to try again.');
    });
    return () => { active = false; };
  }, [accountId]);

  async function save(next: boolean) {
    setConfirming(false);
    setSaving(true);
    setError('');
    try {
      const result = await window.tendo.setCampusDetection(accountId, next);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEnabled(result.data);
      if (!result.data) onDisabled();
    } catch {
      setError('Could not save campus network settings. Reopen settings to check.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="general-settings-section">
    <header className="settings-section-heading">
      <span className="eyebrow">Privacy</span>
      <h3>Campus network</h3>
      <p>Check connectivity when this Profile refreshes on this device. Attendance works independently.</p>
    </header>
    <label className="notification-switch-row">
      <span><strong>Detect campus network</strong>
        <small>{enabled ? 'On. Checks send your session token without verifying the server certificate.' : 'Off by default. No status requests while off.'}</small>
      </span>
      <input aria-label="Detect campus network" type="checkbox" checked={enabled === true}
        disabled={enabled === null || saving} onChange={() => enabled ? void save(false) : setConfirming(true)} />
    </label>
    {error && <p role="alert">{error}</p>}
    {confirming && <Dialog as="section" className="editor-dialog" titleId="campus-warning-title"
      descriptionId="campus-warning-details" initialFocusSelector=".secondary-button" onClose={() => setConfirming(false)}>
      <h2 id="campus-warning-title">Enable campus detection?</h2>
      <p className="form-intro" id="campus-warning-details">
        Tendo sends your TARUMT session token to a status server without verifying its TLS certificate.
        If that fails, it may retry at an address supplied by the network.
        Someone impersonating the server could capture your token and access your account.
        Leave this off to avoid that risk. You can still submit attendance.
      </p>
      <div className="confirmation-actions">
        <button className="secondary-button" type="button" onClick={() => setConfirming(false)}>Keep off</button>
        <button className="primary-button" type="button" onClick={() => void save(true)}>Enable detection</button>
      </div>
    </Dialog>}
  </section>;
}
