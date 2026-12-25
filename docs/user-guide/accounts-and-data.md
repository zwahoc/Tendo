# Profiles, settings and local data

## Semester identifiers

The semester selector shows academic identifiers such as **202605** and
**202609**, with **Pending identifier** for an unassigned workspace. A known
identifier stays locked during automatic refresh and synchronization.

Open **Manage semesters** to explicitly set or correct an identifier. Enter
the six-digit code and the exact confirmation shown. Another semester cannot
already own that identifier. A correction changes identity, not which records
belong to the workspace. Existing work with an unknown identity is held for
confirmation rather than relabelled from the latest available timetable.

If an archive contains mixed semesters, do not simply rename it or reset the
app. A backed-up, verified repair must separate the records. Old Planner
items and grade plans should remain in the completed semester.

Tendo has two kinds of account. A **TARUMT Profile** is a student login with its
own academic records. An optional **Tendo Cloud Account** owns the shared
workspace used by your devices. They use separate passwords.

## Log in or restore

For local use, enter an authorized student ID and TARUMT password. The saved
Profile list keeps three cards visible and scrolls vertically for additional
Profiles. Only the selected card displays login progress.

For an empty installation, choose **Continue with Tendo Cloud**. After Cloud
login, Tendo imports Profile identities and academic records into SQLite and
returns to the saved-Profile chooser. Imported Profiles start Locked. Select one
and enter its TARUMT password once on this device to enable live TARUMT actions.
Cloud does not transfer that password or the TARUMT session.

## General settings

Open the gear in the application header.

- Profile settings appear first: label and TARUMT device ID/model.
- **Detect campus network** is off by default. Review the
  [token risk](./attendance.md#campus-network-indicator) before enabling it.
- Cloud settings include project configuration, Cloud account, Profile roster,
  synchronization and destructive controls.
- The `?` handbook covers both areas and is also available beside the theme
  button on Login. Handbook examples are anonymous.

The Profile label drives greetings and the account selector. Editing it does not
change the official TARUMT record.

TARUMT requires a device ID and model for login. Tendo generates stable fallback
values if both are omitted and presents a keep-or-customize prompt afterward.
Changing the identity invalidates the saved TARUMT session. Contact the Tendo
developer for help obtaining appropriate values; an identity is not a guarantee
against institutional validation or monitoring.

## Switch Profiles

Choose another saved Profile from the header selector. Tendo reuses a valid
session or attempts reauthentication. Only the selected Profile receives native
attendance and deadline reminders.

A switch can take longer while live records and Cloud data refresh.
[See troubleshooting](./troubleshooting.md#account-switching-takes-time).

## Refresh the current Profile

Use the circular-arrow button in the application header to refresh the selected
Profile. One action checks today's attendance, course attendance rates, optional
campus connectivity, daily punch count, semester timetable, attendance details,
official exam timetable, and official results. Planner and Marks then reload
the refreshed SQLite records.

The button does not force a Cloud sync. Updated local records enter the normal
Cloud synchronization cycle. If part of the TARUMT refresh fails, Tendo keeps
available cached data and reports the affected area.

## Cloud connection and sync controls

Use your own Supabase project or a trusted operator's prepared Private Tendo
Server. Provide its Project URL and publishable key, then create or log into a
Tendo Cloud Account. Do not enter administrator secrets. See
[Configuration](../getting-started/configuration.md) for database preparation.

The first successful Cloud login binds this installation to that project and
Cloud account. Changing the Cloud account requires a complete local reset.
Multiple authorized TARUMT Profiles can still belong to the one workspace.

When no conflicts exist, the header Cloud button directly pauses or resumes
sync. Its icon changes with the state. Resume immediately runs a sync cycle.
When a numbered conflict badge appears, the button opens a compact dialog for
Pause/Resume and **Review**. Full project administration remains under the gear.

Pause affects Cloud transfer only. Local editing and eligible native reminders
continue. The background Cloud worker covers all linked Profiles, not just the
currently selected one.

## Remove one Profile

The Cloud Profile roster offers two typed-confirmation scopes:

| Choice | This device | Cloud and other devices |
|---|---|---|
| This device only | Deletes the linked Local Profile, credentials and academic records | Cloud remains available for a later restore |
| Everywhere | Deletes the Local Profile and records | Deletes the Cloud Profile and its records; other linked devices remove their local copy when synchronization observes the deletion |

Both require `REMOVE <student ID>` exactly. Other Cloud accounts are unaffected,
including independent representations of the same student ID.

Device-only removal is not Cloud deletion. A later TARUMT login attempts to
reconnect the matching student ID and synchronize. Verify the restored data;
a populated local dataset may still encounter the initial-source guard.

The older **Remove this saved account** controls in Profile settings are
local-only: retain an academic archive, or delete the local login and records.
They are distinct from Cloud **Everywhere** removal.

Logout invalidates the selected TARUMT session but keeps local academic records.
Neither logout nor Profile removal releases the installation's Cloud binding.
External attachment files are never deleted by these actions.

## Reset or replace a workspace

| Action | Confirmation | Consequence |
|---|---|---|
| Reset this device | `RESET TENDO` | Erases local Profiles, credentials, records, preferences and Cloud binding. Cloud is unchanged. |
| Use Cloud on this device | `RESET TENDO` | Discards the local dataset and imports the Cloud workspace. |
| Replace Cloud with this device | Cloud password and `REPLACE CLOUD DATA` | Stages local data, promotes a new Cloud generation, and invalidates older connected replicas. |
| Erase Cloud workspace | Cloud password and `ERASE CLOUD DATA` | Erases shared records but keeps the Cloud Auth identity. Connected replicas reset when they detect the new generation. |

Initial source selection keeps one complete dataset. It does not combine two
populated workspaces. An offline device cannot observe deletion until it reconnects.
Do not use real data to rehearse these destructive actions.

## Database locations

| Run type | Normal SQLite path |
|---|---|
| Development | `<repository>/.tendo-dev/tendo.sqlite` |
| Packaged macOS | `~/Library/Application Support/Tendo/tendo.sqlite` |
| Packaged Windows | `%APPDATA%\Tendo\tendo.sqlite` |
| Explicit override | `<TENDO_DATA_DIR>/tendo.sqlite` |

These files contain private academic data, encrypted credentials and local
attendance codes. Keep them out of Git, issues, screenshots and shared folders.

## Backup and recovery

There is no in-app SQLite export/import yet.

For a backup, explicitly quit every Tendo process using the database. Closing the
window only hides it. Prefer a consistent SQLite backup through a SQLite-aware
tool rather than copying a live file. If the SQLite CLI is installed, for example:

```sh
sqlite3 "/path/to/tendo.sqlite" ".backup '/secure/path/tendo-backup.sqlite'"
sqlite3 "/secure/path/tendo-backup.sqlite" "PRAGMA integrity_check;"
```

Use a new destination filename. SQLite can hold recent writes in a
`tendo.sqlite-wal` file; copying only the main file during a live session can
lose those writes. Do not delete WAL/SHM files to make a backup appear clean.

Restoring is an offline recovery procedure, not a supported cross-device import.
Preserve the current database and sidecar files before replacing anything.
Saved passwords and sessions depend on the originating OS credential store;
Cloud binding, Device IDs, and generations also travel with a raw SQLite copy.
A restored old generation may be reset by Cloud on reconnect.

For another computer, use Tendo Cloud and enter each TARUMT password locally.
Attachment references synchronize, but the original files stay on their source
device.
