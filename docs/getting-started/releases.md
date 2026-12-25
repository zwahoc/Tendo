# Desktop downloads and releases

## Install a release

Use the [Tendo releases page](https://github.com/zwahoc/Tendo/releases) when
a release is available. Check the version, release notes and platform.
In a preview, choose **Preview with demo data**. It uses a separate data
directory and does not ask for TARUMT credentials. Only a configured
release supports signing in to an authorized TARUMT account.
Tendo is unofficial. Upstream access can change at any time.

| Platform | Download | Signing |
|---|---|---|
| Apple Silicon macOS | `Tendo-<version>-arm64.dmg` | Ad-hoc signature, no Developer ID or notarization |
| Windows 11 x64 | `Tendo-<version>-Setup.exe` | Unsigned per-user installer |

Download the matching checksum or `SHA256SUMS.txt`. On macOS, run the first
command from the download folder with the release version in the filename.
On Windows, use the second command in PowerShell.

```sh
shasum -a 256 Tendo-0.1.0-arm64.dmg
```

```powershell
Get-FileHash .\Tendo-0.1.0-Setup.exe -Algorithm SHA256
```

Compare the digest with the exact file's entry. Stop if it differs. A
matching checksum detects changed bytes but cannot authenticate an untrusted
publisher or release page.

If you already have Tendo, keep the preview separate from your regular
installation. On a Mac, copy the preview into a separate folder for testing.
On Windows, use a disposable account for the preview installer.

For a regular installation or upgrade, follow these steps.

1. Quit Tendo from the tray or menu bar. Closing the window leaves it running.
   Before upgrading, [back up your data](../user-guide/accounts-and-data.md#backup-and-recovery).
2. On Mac, open the disk image, drag Tendo into Applications and eject the
   image. If you already keep Tendo elsewhere, update the existing copy in
   place to avoid duplicate launchers. On Windows, run the installer in your
   own user account. Start at sign-in is optional and unchecked by default.
   The preview installs as **Tendo Preview**. Quit any previous copy before
   installing. Remove a legacy Squirrel installation separately before
   switching to a configured Windows release.
3. Launch Tendo and check that the expected workspace opens. Updates are
   manual. Avoid running an older build on an upgraded database.

Gatekeeper or SmartScreen may warn or block launch. Verify the source and
follow your device policy. See [Apple's guidance](https://support.apple.com/en-us/102445)
and [Microsoft's guidance](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).
Do not turn off system protections. With ad-hoc builds, macOS may ask again
for access to **Tendo Safe Storage** after an update. Only approve a prompt
for a copy you recognize and trust. Keep Keychain credentials private.

## Build a preview locally

Use Node 24 on the target platform. In a clean checkout, run

```sh
npm ci
npm run verify
npm run docs:check
npm run release:build
```

The script builds a fresh application, checks the packaged files, adds
license notices and runs desktop and AI smoke tests. Files and their
individual `.sha256` checksums appear in `out/release/`. The version comes
from `package.json`. Check the exit status before using any existing output.

On macOS, the script verifies the signature, creates a compressed disk
image, mounts it read-only, copies Tendo into a temporary directory and
runs both tests against that copy. The tests use separate SQLite and
Electron data. The AI test uses in-memory Mac credential storage, so it
does not verify the real Keychain or an upgrade of saved credentials.

On Windows, install [Inno Setup 6](https://jrsoftware.org/isinfo.php)
before building. The Windows 2025 CI image provides the compiler. Set
`ISCC_PATH` for a nonstandard installation. The build tests the packaged
executable before creating the installer. Hosted Windows jobs also set
`TENDO_TEST_INSTALLER=true` to install, exercise launch at login and
uninstall on a disposable runner. Keep this option off on personal machines.

Ordinary CI tests preview builds. Public CI does not upload installers or
screenshots. Private CI verifies uploaded previews against their checksums.
A release requires a separate manual action.

## Prepare a GitHub draft

Only the new public `zwahoc/Tendo` repository is eligible. The workflow
requires a manually selected version tag pointing to a commit on main.
It never renames repositories, creates tags or publishes a release.

1. Review the source tree, licenses, dependency audit, product version and
   test results. Match `package.json` and the lockfile to a three-part version.
2. After release preparation is approved, create and push the matching
   `vX.Y.Z` tag from the reviewed commit. Use protected tags. Configure the
   GitHub `distribution` environment with trusted reviewers before using
   the configured option.
3. Dispatch **Prepare draft release** at that tag. For example, for an
   existing `v0.1.0` tag, the preview command is
   `gh workflow run release.yml --ref v0.1.0 -f profile=preview`.
4. Source checks run first. The workflow creates a new draft, builds on
   Apple Silicon and Windows x64 and uploads each tested download and
   checksum directly to that draft. The final job downloads both assets,
   compares their hashes and attaches `SHA256SUMS.txt`.
5. A failed build may leave an incomplete draft. Keep it unpublished.
   Review failures and the tag before cleaning up the draft and retrying.
   The workflow does not overwrite an existing release.
6. Review both downloads on clean devices and check upgrades, the release
   notes, version, profile, checksums and remaining issues. Publication is
   a separate manual decision.

## Distribution configuration

Preview builds exclude developer signing values, even when configured in
the current shell or Vite environment files. Release builds also skip
loading `.env.local` from the launch directory.

Configured builds require explicit selection and a separately supplied
`TENDO_DISTRIBUTABLE_REQUEST_KEY` approved for **public redistribution**.
Only supply it through the protected distribution environment. The build
fails if it is absent. Never substitute a private development key. The
value becomes recoverable from the finished application, even when stored
as an Actions secret. Code signing and GitHub masking cannot hide it from
recipients. Without permission to distribute it, keep using previews.

The release process does not require a paid signing account, Google OAuth
rollout, shared Cloud server or automatic update service. Users supply
their own optional provider configuration.
