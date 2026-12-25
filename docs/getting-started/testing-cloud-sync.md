# Testing Cloud synchronization

Use disposable Cloud accounts and isolated local data. Reset, replacement and
everywhere Profile removal destroy data by design. Do not test these against the
only copy of your academic workspace.

## Before testing

1. Use Node 24 and run `npm run verify` and `npm run docs:check`.
2. Prepare the project's current migrations. The app requires Cloud schema 16;
   its UI displays **Supabase PostgreSQL Database ready**, not a schema number.
3. Back up your normal SQLite database using the
   [backup procedure](../user-guide/accounts-and-data.md#backup-and-recovery).
4. Build the package you intend to test. These steps do not package or sign it.

Local Supabase verification uses `npm run cloud:start:local` followed by
`npm run cloud:verify:local`. The latter resets the local test database before
pgTAP; it does not reset a linked hosted project. Docker is required for those
developer commands, not for ordinary Tendo users.

## Isolate both kinds of local storage

`TENDO_DATA_DIR` selects the SQLite directory. Electron userData also holds
Chromium storage and participates in single-instance behavior. Use a separate
`--user-data-dir` for simultaneous replicas, as the smoke scripts do.

For a sequential development test, quit other Tendo instances, then on macOS:

```sh
tendoTestRoot="$(mktemp -d)"
TENDO_DATA_DIR="$tendoTestRoot/data" TENDO_DISABLE_LOGIN_ITEM=true npm start
```

Keep the directory value. A new `mktemp` call creates a different replica.

For simultaneous packaged replicas on macOS, run each from its own terminal
with a different root:

```sh
tendoTestRoot="$(mktemp -d)"
TENDO_DATA_DIR="$tendoTestRoot/data" TENDO_DISABLE_LOGIN_ITEM=true \
  ./out/Tendo-darwin-arm64/Tendo.app/Contents/MacOS/Tendo \
  "--user-data-dir=$tendoTestRoot/electron"
```

For a packaged replica in Windows PowerShell:

```powershell
$tendoTestRoot = Join-Path $env:TEMP ('tendo-test-' + [guid]::NewGuid().ToString('N'))
$env:TENDO_DATA_DIR = Join-Path $tendoTestRoot 'data'
$env:TENDO_DISABLE_LOGIN_ITEM = 'true'
& .\out\Tendo-win32-x64\Tendo.exe "--user-data-dir=$(Join-Path $tendoTestRoot 'electron')"
```

Use dedicated terminals or clear the test environment variables before launching
your everyday installation. These test launches deliberately suppress login-item
registration and do not prove OS startup behavior.

## Project configuration smoke

After packaging and supplying public developer defaults from the repository
working directory:

```sh
npm run smoke:cloud
```

This checks project reachability and the version reported by the packaged app.
It does not create a Cloud account, verify replication, or prove every policy is
correct. Operator-level integrity checks are separate:

```sh
npm run cloud:lint:hosted
npm run cloud:check:hosted
```

Use an explicitly linked test project. These checks are read-only; migration
pushes are not.

## Import and normal synchronization

1. On Device A, connect the prepared project and a disposable Cloud account.
2. Connect a TARUMT Profile you are authorized to use.
3. Save a Planner item and grade plan, then sync.
4. On an empty Device B, choose **Continue with Tendo Cloud** and the same Cloud account.
5. Confirm imported Profiles appear in the saved chooser. Unlock one with its
   TARUMT password; Cloud did not transfer the password.
6. Confirm Planner and Marks records exist in B's SQLite-backed screens.
7. Edit an item on B, sync, then check A. Repeat in the other direction.
8. Attach a file on A. B should show its source-device reference as unavailable
   without attempting to open A's path.

The active transport is `workspace_records`, not every normalized academic
table in Supabase. Use it when inspecting accepted values.

## Pause, Resume and Realtime

1. Confirm Cloud settings reports Realtime connected or an explicit recovery state.
2. Pause B, edit and sync A, and confirm B does not pull the change.
3. Resume B. Resume itself runs synchronization; a second Sync now click is not required.
4. Quit B, change A, reopen B, and verify cursor recovery.
5. Repeat offline and after sleep. Do not infer success from the Cloud icon alone.

Realtime is a wake-up signal for accepted remote changes. Local edits may wait
for an upload trigger such as the 60-second worker or Sync now. There is no
guaranteed one-second end-to-end delivery time.

## Conflict review

Start with the same accepted item version on both devices.

1. Pause A and change the item's status from Planned to Started.
2. On B, change the status to Submitted and finish syncing.
3. Resume A. A numbered Cloud marker should identify a pending decision.
4. Open the header Cloud control and choose **Review**.
5. Check the item title, disputed field and both values.
6. Choose **Use Cloud version** and confirm A displays Submitted.
7. Repeat with another item and choose **Keep this device**; confirm B receives it.

Also test a grade-plan field and a local deletion competing with a newer Cloud
edit. The opposite direction, editing a record already deleted in Cloud, is a
documented implementation gap and must not be marked passed merely because the
local-delete case passed.

## Initial source selection and resets

A non-empty unbound client joining a non-empty Cloud workspace must offer:

- **Use Cloud on this device**, requiring `RESET TENDO`.
- **Replace Cloud with this device**, requiring the Cloud password and
  `REPLACE CLOUD DATA`.

Check that no merge path appears. Interrupt staging in a disposable test to verify
the previous Cloud generation remains intact until promotion.

**Reset this device** leaves Cloud unchanged. **Erase Cloud workspace** requires
the Cloud password and `ERASE CLOUD DATA`, retains the Cloud Auth identity, and
causes older replicas to reset when they next synchronize.

## Profile removal

Use a disposable Profile. Both scopes require `REMOVE <student ID>`.

- **This device only:** verify the local Profile disappears while Cloud remains.
  Log in again and verify matching and actual record restoration. The
  populated-local/source guard is a known case to inspect, not assume away.
- **Everywhere:** verify Cloud records cascade and the initiating local copy
  disappears. Let another linked device synchronize and verify its local copy
  is also removed. Test the offline/reconnect case.
- Confirm another Cloud account's independent representation is untouched.
- Confirm attachment files on disk are untouched.

## Record the result

Record revision, OS, package type, replica directories, test account scope,
scenario, and observed outcome without recording secrets or personal academic
data. A passing mock or pgTAP test is not evidence of native Windows notification
delivery, campus reachability, or live TARUMT attendance acceptance.
