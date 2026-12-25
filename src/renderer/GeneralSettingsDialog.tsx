import { CampusDetectionSettings } from './CampusDetectionSettings';
import type { AccountSummary } from '../shared/contracts';
import { AccountSettingsPanel } from './AccountSettingsDialog';
import { CloudSettingsDialog } from './CloudSettingsDialog';
import { Dialog } from './Dialog';
import { PageGuide } from './PageGuide';
import { NotificationSettingsPanel } from './NotificationSettingsDialog';
import { TendoAiSettingsPanel } from './TendoAiSettingsPanel';
import { TendoAiCalendarPanel } from './TendoAiCalendarPanel';

export function GeneralSettingsDialog({ account, onClose, onSaved, onRemoved, onDetectionDisabled }: {
  account: AccountSummary;
  onDetectionDisabled: () => void;
  onClose: () => void;
  onSaved: (accounts: AccountSummary[]) => void;
  onRemoved: (accounts: AccountSummary[]) => void;
}) {
  return <Dialog as="section" className="editor-dialog wide general-settings-dialog" titleId="general-settings-title" descriptionId="general-settings-description" initialFocusSelector=".dialog-close" onClose={onClose}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close">×</button>
    <div className="general-settings-header">
      <div className="general-settings-heading-copy"><span className="eyebrow">Tendo controls</span><div className="general-settings-title-row"><h2 id="general-settings-title">General settings</h2><PageGuide page="settings" /></div><p id="general-settings-description" className="form-intro">Manage this Profile first, then its optional Cloud workspace.</p></div>
    </div>
    <section className="general-settings-section profile-settings-section">
      <header className="settings-section-heading"><span className="eyebrow">Profile settings</span><h3>{account.label}</h3><p>Student ID {account.studentId}. Credentials remain encrypted locally on this device.</p></header>
      <AccountSettingsPanel account={account} embedded onClose={onClose} onSaved={onSaved} onRemoved={onRemoved} />
    </section>
    <CampusDetectionSettings key={account.id} accountId={account.id} onDisabled={onDetectionDisabled} />
    <section className="general-settings-section"><header className="settings-section-heading"><span className="eyebrow">Desktop alerts</span><h3>Notifications</h3><p>These preferences apply to this Profile on this device.</p></header><NotificationSettingsPanel accountId={account.id} /></section>
    <TendoAiSettingsPanel accountId={account.id} />
    <TendoAiCalendarPanel accountId={account.id} />
    <CloudSettingsDialog account={account} embedded onClose={onClose} onAccountsChanged={(accounts) => accounts.some((candidate) => candidate.id === account.id) ? onSaved(accounts) : onRemoved(accounts)} />
  </Dialog>;
}
