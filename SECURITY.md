# Security policy

Tendo is independent of TARUMT. Use it at your own risk with authorized
accounts only. Report potential exposure privately, even if you believe the
affected record is only a test fixture.

## Supported version

Security fixes target the latest revision of the default branch. Historical
snapshots and locally modified forks are not separately supported.

## Reporting a sensitive issue

Use **Security → Report a vulnerability** on GitHub if available. Otherwise
use a private contact channel listed by [@zwahoc](https://github.com/zwahoc).
If neither is available, request a private channel without describing the
issue publicly. Never attach a database, network capture, account identifier,
session token, key or unredacted screenshot to a report.

Include only the minimum sanitized information needed to reproduce the problem:

- the affected Tendo revision and operating system;
- the workflow and expected behavior;
- a redacted error category or response shape; and
- whether local data, an authorized account, or an upstream request was involved.

## Campus network detection

Detection starts **off** for each Profile on each device, including upgrades
without a saved preference. While off, Tendo skips the status request and
its DNS fallback. The attendance request does not depend on the indicator.

Enabling **General settings → Detect campus network** allows a dashboard
refresh to send a TARUMT session token without validating the status server's
TLS certificate. A server impersonating that endpoint, including at a
network-supplied fallback address, could obtain the token. This risk exists
even when certificate checks are enabled for ordinary TARUMT requests.
Turn detection off to stop future probes. That cannot recall a token already
sent. Verified TLS compatibility and on-campus validation remain open.

## Optional Google integrations

Gemini can receive chat content, relevant academic records, selected Calendar
event details and the contents of notices, images and PDFs you submit for
analysis. Only share material you may disclose to the provider. Google
Calendar authorization permits event reads and writes. Review changes before
applying them. Keep API keys, OAuth files and tokens out of issues and builds.

## Local data and secrets

- `.env.local`, SQLite files, logs, HAR captures, and build artifacts are ignored by Git.
- Passwords and session tokens are encrypted through Electron `safeStorage` before persistence.
- Ordinary developer packages can embed local signing material. Treat those
  artifacts as private. The [release workflow](docs/getting-started/releases.md#distribution-configuration)
  excludes local keys and requires an explicitly distributable value for a configured build.
- Removing a saved account offers an explicit choice between retaining an academic archive
  and deleting its account-scoped local data.
- A full account or database export should be treated as sensitive even when passwords are absent. Raw SQLite backups include Cloud binding and Device IDs; they are not a safe cross-device identity migration.
- Cloud Profile removal is distinct from local archive/delete. Everywhere removal affects other linked replicas when they synchronize; test it only with disposable data.

## Private Tendo Servers

A Supabase Project URL and publishable key are public client configuration, not
administrator secrets. Anyone who receives both may create a Tendo Cloud Account
while that server permits signup. Row Level Security isolates normal accounts,
but the Supabase project operator can administer hosted records and must disclose
that trust boundary to other users.

Never distribute a secret key, service-role key, database password, direct
connection string, or Supabase personal access token with Tendo. TARUMT passwords,
sessions, and attendance codes remain device-only. Student IDs, labels, returned
names, and preferred TARUMT device IDs/models synchronize as private Profile
metadata and remain visible to the Supabase project operator. Planner attachment
files are not uploaded, but their paths and source Device labels are synchronized
as private Cloud Records.

When AI or Calendar is connected, synced records may include AI memory,
briefs, follow-ups and selected Calendar event details. See
[Cloud configuration](docs/getting-started/configuration.md#optional-private-cloud) before connecting.

## If sensitive data is exposed

Stop sharing the affected build or file. Notify the credential owner privately
so they can revoke or replace affected credentials and assess access. Coordinate
cleanup with maintainers, including any affected history, artifacts and forks.
Deleting a file alone does not invalidate credentials already copied.

## Responsible use

Operate only accounts that you own or are explicitly authorized to use. Tendo is
an unofficial personal tool and is not endorsed by TARUMT. Security reports must
not rely on accessing another person's account or disrupting university services.
