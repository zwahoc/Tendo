# Configuration

Tendo reads development configuration from `.env.local`. This file is
ignored by Git and must not be committed, copied into documentation, or included
in screenshots. Packaged Cloud setup stores public Cloud Configuration through
Settings and gives it priority over these developer defaults.

Skip this file for **Preview with demo data**. For live access, copy the
example with `Copy-Item .env.example .env.local` in PowerShell or run

```sh
cp .env.example .env.local
```

## Environment values

| Name | Required | Purpose |
|---|---:|---|
| `TARUMT_REQUEST_SIGNING_KEY` | Live use | Authorized request-signing material used by the Electron main process. |
| `TARUMT_ALLOW_INSECURE_TLS` | No | Compatibility switch for an upstream certificate problem; keep `false` unless validated testing requires it. |
| `TENDO_DATA_DIR` | No | Overrides the directory containing `tendo.sqlite`, primarily for isolated development and tests. |
| `TENDO_DISABLE_LOGIN_ITEM` | No | Set to `true` to avoid launch-at-login behavior during packaged-app testing. |
| `TENDO_MAC_SIGNING_IDENTITY` | No | Selects a macOS code-signing identity for packaging. |
| `TENDO_SKIP_MAC_SIGNING` | No | Set to `true` to create an unsigned local package. |
| `TENDO_SUPABASE_URL` | Cloud sync | Public URL of the selected Private Tendo Server. |
| `TENDO_SUPABASE_PUBLISHABLE_KEY` | Cloud sync | Public client key for that Private Tendo Server; RLS still controls access. |
| `SUPABASE_PROJECT_REF` | Developer convenience only | The app does not read this variable; pass the project reference explicitly when linking the CLI. |
| `TENDO_ELECTRON_ZIP_DIR` | No | Optional pre-downloaded Electron archive directory used by Forge packaging. |

Live workflows require an authorized TARUMT account and an authorized local
request-signing value. Contact the maintainer privately for setup assistance.
Keep the value out of public discussions, screenshots and version control.
Restart development after changing local configuration.

Production builds can embed that value in the main process. Anyone with the
package may recover it. Review [building and signing](./building-and-signing.md)
before creating artifacts. Leave optional Cloud values empty for local use.
Configure Gemini and Calendar separately in [General settings](../user-guide/tendo-ai.md).

## Optional private cloud

Cloud synchronization is not a public service operated by the Tendo maintainer.
A user may create a Supabase project for personal use or connect to a trusted
operator's prepared Private Tendo Server. Anyone holding that server's Project
URL and publishable key may register a separate account while Supabase signup is
enabled. RLS isolates each account's Cloud Workspace, but the Supabase project
operator remains able to administer hosted records.

For packaged use, the Settings flow asks only for the Project URL and
publishable key. It checks the project and derives the project reference. If the
schema is missing, Tendo opens Supabase SQL Editor and supplies the versioned setup
SQL for one manual copy-and-run step. In-app Verify checks the schema version.
For an existing outdated database, apply only pending migrations with the CLI;
Copy setup SQL currently includes the entire migration history and is not a safe
blind upgrade script. Back up your server and check which migrations have
already run before applying pending files. A second device can use the
same prepared server without repeating the setup SQL.

Users who do not configure Supabase keep the current local-only behavior. Cloud
setup remains available from Settings if they decide to enable it later.

After the first successful Cloud login, Tendo binds that installation to the
server and Cloud user UUID. The public configuration can no longer select another
server without Reset this device. Rotating a publishable key for the same project
remains supported. Pause sync queues local changes and uploads them after Resume.

An upgraded Planner-pilot installation does not silently bind whichever Auth
session happened to remain cached. Cloud settings asks the user to log in again
to confirm the permanent account. After verification, Tendo removes only foreign
pilot links and their sync metadata; local academic data remains.

Never place a Supabase secret key, service-role key, database password, direct
connection string, or personal access token in `.env.local` or the packaged app.

Contributors may validate Cloud migrations locally with:

```sh
npm run cloud:start:local
npm run cloud:verify:local
```

These development-only commands require Docker Desktop, Colima, OrbStack, or an
equivalent Docker runtime. Normal Tendo use and hosted Cloud setup do not.

## Data locations

Development runs store data at:

```text
<repository>/.tendo-dev/tendo.sqlite
```

Packaged macOS builds use Electron's Tendo application-data directory, normally:

```text
~/Library/Application Support/Tendo/tendo.sqlite
```

These locations are local to the current user on each platform. The database contains
academic records and encrypted credential material and should be treated as sensitive.

Packaged Windows builds use:

```text
%APPDATA%\Tendo\tendo.sqlite
```

## Isolated test workspace

To launch Tendo against a separate data directory:

```sh
tendoTestData="$(mktemp -d)"
TENDO_DATA_DIR="$tendoTestData" npm start
```

Reuse the same directory to reopen this replica. `TENDO_DATA_DIR` changes SQLite
storage only. It does not isolate Electron userData
or bypass the single-instance lock. Quit other Tendo instances for a sequential
test; use the [two-replica guide](./testing-cloud-sync.md) for concurrent tests.
PowerShell examples are included there. Do not repurpose `HOME` or other system
variables to redirect application data.

## Safe configuration practices

- Share `.env.example`, never `.env.local`.
- Use synthetic demo data for screenshots and UI testing.
- Redact absolute paths when they reveal personal directory names.
- Use the [backup guidance](../user-guide/accounts-and-data.md#backup-and-recovery); never copy only a live SQLite main file and ignore its WAL.
- Report exposures privately using the [security policy](../../SECURITY.md).
