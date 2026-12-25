import { useState, type FormEvent } from 'react';
import type { AccountSummary } from '../shared/contracts';
import { Dialog } from './Dialog';
import { DeviceIdentityNotice } from './DeviceIdentityNotice';
import { FormSection } from './FormSection';

interface AccountSettingsProps {
  account: AccountSummary;
  onSaved: (accounts: AccountSummary[]) => void;
  onRemoved: (accounts: AccountSummary[]) => void;
  onClose?: () => void;
  embedded?: boolean;
}

export function AccountSettingsPanel({ account, onClose, onSaved, onRemoved, embedded = false }: AccountSettingsProps) {
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const result = await window.tendo.updateAccount({
      accountId: account.id,
      label: String(form.get('label')).trim(),
      deviceId: String(form.get('deviceId')).trim(),
      deviceModel: String(form.get('deviceModel')).trim(),
    });
    setBusy(false);
    if (result.ok) { onSaved(result.data); if (!embedded) onClose?.(); } else setError(result.message);
  }

  async function remove(mode: 'archive' | 'delete') {
    setBusy(true);
    const result = await window.tendo.removeAccount(account.id, mode);
    setBusy(false);
    if (result.ok) { onRemoved(result.data); onClose?.(); } else setError(result.message);
  }

  return <form className={embedded ? 'settings-profile-panel' : 'account-editor'} onSubmit={save}>
        {!embedded && <><span className="eyebrow">Account settings</span><h2 id="account-settings-title">{account.label}</h2><p id="account-settings-description" className="form-intro">Student ID {account.studentId}. Credentials remain encrypted locally.</p></>}
        <div className="guided-form">
          <FormSection step="01" title="Profile">
            <div className="form-grid">
              <label><span>Account label</span><input name="label" defaultValue={account.label} required /></label>
            </div>
          </FormSection>
          <FormSection step="02" title="TARUMT device identity">
            <DeviceIdentityNotice />
            <div className="form-grid two">
              <label><span>Device ID</span><input name="deviceId" defaultValue={account.deviceId} required /></label>
              <label><span>Device model</span><input name="deviceModel" defaultValue={account.deviceModel} required /></label>
            </div>
          </FormSection>
        </div>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <footer className="guided-form-footer"><small>Changes apply the next time this account logs in</small><button className="primary-button" disabled={busy} type="submit">Save account</button></footer>
        <button className="danger-zone-toggle" type="button" onClick={() => setRemoving((value) => !value)}>Remove this saved account…</button>
        {removing && <div className="remove-choices"><p>Choose each time how Tendo handles this account’s local academic records.</p><button type="button" disabled={busy} onClick={() => void remove('archive')}>Remove login, retain archive</button><button type="button" disabled={busy} className="destructive-button" onClick={() => void remove('delete')}>Delete login and all local data</button></div>}
      </form>;
}

export function AccountSettingsDialog(props: Omit<AccountSettingsProps, 'embedded'> & { onClose: () => void }) {
  return <Dialog as="section" className="editor-dialog account-editor" titleId="account-settings-title" descriptionId="account-settings-description" initialFocusSelector=".dialog-close" onClose={props.onClose}>
    <button className="dialog-close" type="button" onClick={props.onClose} aria-label="Close">×</button>
    <AccountSettingsPanel {...props} />
  </Dialog>;
}
