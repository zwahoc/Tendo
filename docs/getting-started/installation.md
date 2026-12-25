# Installation

For a packaged download, use [Desktop downloads](./releases.md).

This guide sets up a local Tendo development workspace. Live TARUMT workflows
require an account that you own or are explicitly authorized to operate.

## Prerequisites

- Apple Silicon Mac or Windows 11 x64.
- Git.
- Node.js 24 and npm. The repository includes `.nvmrc` and accepts Node versions
  `>=24 <26`.
- Xcode Command Line Tools are required only for macOS packaging.

If `nvm` is installed:

```sh
nvm install
nvm use
```

Homebrew users can instead install Node 24 and place it first on `PATH` for Tendo commands.

## Clone and install

```sh
git clone https://github.com/zwahoc/Tendo.git
cd Tendo
npm ci
```

The demo runs without a local environment file. For live access, read
[Configuration](./configuration.md) before supplying any credentials.

## Verify the workspace

```sh
npm run verify
npm run docs:check
```

`npm run verify` performs the strict TypeScript check and automated test suite.

## Start Tendo

```sh
npm start
```

Choose **Preview with demo data** on the welcome screen to explore Courses,
Planner, and Marks without a live account. The demo workspace is synthetic and
does not write TARUMT credentials.

For live use, sign in with an authorized student account. Tendo stores the account
locally and may prompt once to keep its generated device identity or replace it
with values supplied by the user.

There is no Docker requirement for ordinary desktop use or hosted Cloud access.
A Docker-compatible runtime is needed only to run the local Supabase developer
database tests. See [Testing Cloud synchronization](./testing-cloud-sync.md).

## Test on Windows

In PowerShell, run `npm start` for a development session or
`npm run make` for the legacy unsigned x64 Squirrel installer under
`out/make/squirrel.windows/x64/`.

Start with demo or local-only data. Back up any existing database before
opening it in a newer build. If you test Cloud, upgrade both devices before
resuming sync. Use disposable records when checking Calendar and notification features.

## Next steps

- Read [Building and signing](./building-and-signing.md) before creating a package or installer.
- Read [Accounts and local data](../user-guide/accounts-and-data.md) before copying,
  removing, or restoring a Tendo database.
- Use [Troubleshooting](../user-guide/troubleshooting.md) if Electron Forge reports
  an unsupported Node version or signing failure.
