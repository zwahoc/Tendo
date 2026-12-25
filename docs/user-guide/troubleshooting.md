# Troubleshooting

## Unsupported Node.js version

Tendo requires Node.js 24 for the supported Forge workflow.

```sh
node --version
nvm use
```

Homebrew users may run commands with Node 24 first on `PATH`:

```sh
PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run package
```

## Package cannot find a signing identity

List available macOS identities:

```sh
security find-identity -v -p codesigning
```

Set the intended identity explicitly or create an unsigned development package:

```sh
TENDO_MAC_SIGNING_IDENTITY="Apple Development: Your Name (TEAMID)" npm run package
TENDO_SKIP_MAC_SIGNING=true npm run package
```

## Tendo does not appear in Notification settings

On macOS, run the signed package. On Windows, use the installed app
with its Start Menu shortcut and notification identity. Use the tray's **Send Test
Notification** action. A development Electron host does not prove the installed
app's notification behavior.

If notifications work but System Settings retains an old Electron icon, quit Tendo and restart
macOS. The bundle icon is cached by Launch Services and Notification Center.

## Account switching takes time

Tendo may need time to refresh the selected Profile and sync Cloud changes.
Check your connection. Keep the local database intact.

## Raw time text in a success receipt

The success modal still prints the saved `classTime` string directly. Some values
are ISO ranges. Paper Trail formats separate start/end timestamps. This is a
presentation gap, not evidence that TARUMT recorded the wrong class time.

## Cloud database setup or upgrade fails

- Enter only a Project URL and publishable key in Tendo.
- Treat Copy setup SQL as first-time setup for an empty project. For an upgrade,
  apply only pending migrations rather than rerunning all setup SQL.
- In-app Verify checks schema version; the separate hosted integrity command
  checks tables, grants and RLS.
- A Supabase CLI temporary-role authentication error is not proof that Tendo's
  normal Cloud Auth session is broken. Retry the read-only check once and verify
  CLI project access; do not put administrator credentials into Tendo.

See [Cloud setup](../getting-started/configuration.md#optional-private-cloud).

## No notification was delivered

- Confirm Tendo is allowed in the operating system's notification settings.
- Confirm the packaged Tendo process is still running in the menu bar or system tray.
- Confirm the relevant account is currently selected.
- Confirm a Planner item is still Planned or Started.
- Use **Send Test Notification** to separate permission problems from schedule eligibility.
- Remember that exact-time execution is unavailable while the computer is asleep or Tendo is quit.

## Campus network unchecked or unconfirmed

Detection is optional and off by default. A failed status request cannot
establish whether you are on campus. You can submit attendance independently.
Read the [token warning](./attendance.md#campus-network-indicator) before
changing this setting.

## Login or live synchronization fails

- Verify `.env.local` contains the authorized request-signing value.
- Keep `TARUMT_ALLOW_INSECURE_TLS=false` unless validated compatibility testing requires otherwise.
- Confirm the saved device identifier and model are appropriate for the account.
- Use the processed Tendo error category; do not post raw authenticated requests publicly.
- Cached academic data may remain available after a connectivity failure.

## Find the local database

Development:

```text
<repository>/.tendo-dev/tendo.sqlite
```

Packaged macOS build:

```text
~/Library/Application Support/Tendo/tendo.sqlite
```

Windows packages normally use `%APPDATA%\\Tendo\\tendo.sqlite`. See
[backup and recovery](./accounts-and-data.md#backup-and-recovery) before copying it.

Quit Tendo before opening the database in an external SQLite tool. Avoid modifying tables manually;
schema and JSON contracts are documented for inspection and migration work, not routine editing.

## Reset an isolated development workspace

Use a new explicit data directory rather than deleting an uncertain path:

```sh
TENDO_DATA_DIR="$(mktemp -d)" npm start
```

This selects a separate empty SQLite database. For simultaneous clients, also
isolate Electron userData as described in [Testing Cloud synchronization](../getting-started/testing-cloud-sync.md).
`TENDO_DATA_DIR` alone does not isolate the application's single-instance lock.

## Request help safely

Run `npm run verify` and `npm run docs:check`, note the exact Tendo revision and operating-system version,
and provide a sanitized reproduction. Follow [SECURITY.md](../../SECURITY.md) for sensitive issues.
