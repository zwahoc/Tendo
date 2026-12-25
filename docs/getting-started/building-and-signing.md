# Building, signing and testing packages

Use Node 24 and run commands from the repository root. Build each release on its
target operating system. Tendo's Forge configuration uses the host platform to
select icons and platform packaging behavior.

## Choose the right command

| Command | Purpose |
|---|---|
| `npm start` | Development Electron app with Vite |
| `npm run verify` | TypeScript and automated application tests |
| `npm run docs:check` | Local documentation structure, link and terminology checks |
| `npm run package` | Standalone application directory, not an installer |
| `npm run make` | Local ZIP or Squirrel installer using developer configuration |
| `npm run release:build` | Build and test a [versioned download](./releases.md) with a SHA-256 checksum |
| `npm run smoke:electron` | Exercise an existing package with isolated test data |
| `npm run test:chat-ui` | Check chat-list and rename interactions in both themes with synthetic bridge data; no packaging |
| `npm run test:marks-layout` | Check compact Marks cards, baseline and threshold containment, both themes, and AI open/closed with synthetic data; no packaging |
| `npm run smoke:installer:windows` | Install, test and uninstall a Windows artifact |
| `npm run smoke:cloud` | Check an existing package against configured Supabase; no Cloud login or data-sync test |

`npm run test:e2e` packages before running smoke. It is not a tests-only command.
Do not package during a documentation-only review unless requested.

## macOS

Build from a clean checkout without private configuration when testing the
demo. The main-process build can embed the TARUMT request-signing value from
the environment or a local Vite environment file on **both platforms**.
Treat a configured build as sensitive. A signature or an ASAR archive does
not keep embedded values secret. Do not attach private packages to issues.

With a suitable local Apple Development identity:

```sh
npm run package
codesign --verify --deep --strict --verbose=2 out/Tendo-darwin-arm64/Tendo.app
```

Forge requests `Apple Development` by default. To select a particular identity:

```sh
TENDO_MAC_SIGNING_IDENTITY="Apple Development: Your Name (TEAMID)" npm run package
```

Without a signing identity, use an unsigned local package:

```sh
TENDO_SKIP_MAC_SIGNING=true npm run package
```

A paid Apple distribution account is not required to develop Tendo or build the
unsigned package. An available development identity is a separate local setup.
Neither option is Developer ID distribution signing or notarization.

Repackaging rebuilds the bundle and signs it again when signing is enabled.
Changing files inside a signed bundle invalidates its signature. Fix source and
rebuild instead of editing the generated application.

## Windows 11 x64

For public downloads, install [Inno Setup 6](https://jrsoftware.org/isinfo.php)
and follow [Desktop downloads](./releases.md). Use `npm run release:build`.
For installer tests on disposable Windows accounts, set
`TENDO_TEST_INSTALLER=true` before the build. The test runs the actual
uninstaller and verifies removal of the program directory, shortcut and
Windows registrations. The CI job repeats this check after reinstall.

### Legacy developer packages

In PowerShell on Windows:

```powershell
npm run verify
npm run docs:check
npm run make
```

Forge uses Squirrel.Windows with executable `Tendo.exe` and installer
`Tendo-Setup.exe`. The current repository does not configure a Windows release
certificate. Unsigned builds may receive Windows reputation warnings.

`npm run icons:windows` regenerates the committed ICO from the source PNG.
The installed app uses Squirrel `Update.exe` for login launch, not a hard-coded
version directory. The legacy Squirrel uninstaller may leave program files behind.
Use the Inno Setup download for Windows releases.

If the packaged window crashes at startup on Windows, build with the stock
Electron launcher and repeat the smoke tests:

```powershell
$env:TENDO_WINDOWS_STOCK_LAUNCHER = 'true'
npm run make
Remove-Item Env:TENDO_WINDOWS_STOCK_LAUNCHER
```

The compatibility build uses the same app files and keeps renderer sandboxing
enabled. `Tendo.exe` retains Electron's executable icon and version information,
which Windows may show in shortcuts. The installer is still `Tendo-Setup.exe`.

## Output paths

| Artifact | Path |
|---|---|
| Apple Silicon application | `out/Tendo-darwin-arm64/Tendo.app` |
| macOS archive | `out/make/zip/darwin/arm64/` |
| Windows x64 application | `out/Tendo-win32-x64/Tendo.exe` |
| Windows release installer and digest | `out/release/` |
| Legacy Windows installer and metadata | `out/make/squirrel.windows/x64/` |

The application directories follow the host platform and architecture. Windows
on Arm and Intel Mac release validation are not part of the current support claim.

## Package verification

After producing a fresh package:

```sh
npm run smoke:electron
```

The script uses separate SQLite and Electron user-data directories under
`.tendo-dev/`. It checks the demo workflow, dialog behavior, and hide-on-close
lifecycle. Windows checks include application-menu policy, secure-storage
round trip, and single-instance behavior.

For the packaged Tendo AI flow, set `TENDO_AI_SMOKE_EXECUTABLE` to the absolute
path of the packaged executable, then run `npm run smoke:ai`. For example:

```sh
TENDO_AI_SMOKE_EXECUTABLE="$PWD/out/Tendo-darwin-arm64/Tendo.app/Contents/MacOS/Tendo" npm run smoke:ai
```

```powershell
$env:TENDO_AI_SMOKE_EXECUTABLE = Join-Path $PWD 'out/Tendo-win32-x64/Tendo.exe'
npm run smoke:ai
```

This uses a temporary synthetic Profile, separate Electron user data, and
mocked model responses, not your student records or API quota. It checks chat
reads, corrected/superseded reviews, Apply, verified results, and changed-source
snapshots. Screenshots are written to `.artifacts/tendo-ai-smoke/`. Both desktop
CI jobs run this check after packaging.

For legacy Squirrel validation:

```powershell
npm run smoke:installer:windows
```

> [!CAUTION]
> Run the installer smoke test on a disposable test account or CI machine.
> It installs into the current user's local application directory, tests startup
> registration, and uninstalls the app. It refuses to run over an existing Tendo
> installation.

Smoke results are not live attendance acceptance or physical notification-delivery
evidence. A package already present in `out/` may predate your source changes.

## Cloud packaging

Forge copies `supabase/migrations/` to `resources/migrations/` and bundles the
icon assets. Cloud users normally enter public project configuration in Settings.

`npm run smoke:cloud` starts an isolated package from the repository directory.
Set `TENDO_SMOKE_EXECUTABLE` to test an executable outside the usual `out/` path.
For ordinary local packages, supply public developer defaults through `.env.local` or the
launch environment. Those defaults are not automatically embedded like the
TARUMT request-signing key. A normal Finder/Explorer launch may have a different
working directory; use in-app Cloud configuration for it.

## CI

The checked-in workflow runs:

1. Ubuntu source scanning, a production dependency audit, typecheck, tests and documentation checks.
2. Windows verification, Inno Setup build, installation, removal and reinstallation.
3. An ad-hoc signed Apple Silicon DMG and smoke tests on the app copied from that image.

CI checks Supabase migrations and pgTAP tests in an isolated runner.
Private CI also checks the uploaded previews against their SHA-256 hashes.
Live Cloud accounts and physical notification delivery need separate testing. Do not place real TARUMT credentials or signing
material in fixtures to make demo CI pass.

Developer ID/notarization, Windows release signing, and automatic updates remain
deferred. Rebuild distribution archives explicitly rather than sharing an old ZIP.
