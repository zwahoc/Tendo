<div align="center">
  <img src="assets/tendo-app-icon.png" width="128" alt="Tendo application icon">
  <h1>Tendo</h1>
  <p><strong>Attendance, academic deadlines, and grade planning for TARUMT students in one local-first desktop app.</strong></p>
  <p>
    <img src="https://img.shields.io/badge/Electron-43.10.1-47848f" alt="Electron 43.10.1">
    <img src="https://img.shields.io/badge/React-19.2.8-087ea4" alt="React 19.2.8">
    <img src="https://img.shields.io/badge/TypeScript-7.0.2-3178c6" alt="TypeScript 7.0.2">
    <img src="https://img.shields.io/badge/SQLite-local-005a8b" alt="SQLite local">
    <a href="https://github.com/zwahoc/Tendo/actions/workflows/ci.yml"><img src="https://github.com/zwahoc/Tendo/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1f4034" alt="MIT License"></a>
    <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-ff805d" alt="Supported platforms: macOS and Windows">
  </p>
</div>

![Tendo Courses showing the attendance ticket, latest class and course punchcards with demo data](docs/assets/tendo-courses.png)

## Download Tendo v0.1.0

- [**Download for Mac**](https://github.com/zwahoc/Tendo/releases/download/v0.1.0/Tendo-0.1.0-arm64.dmg) · Apple Silicon (.dmg)
- [**Download for Windows**](https://github.com/zwahoc/Tendo/releases/download/v0.1.0/Tendo-0.1.0-Setup.exe) · Windows 11 x64 (.exe)

The Mac app is ad-hoc signed and unnotarized. The Windows installer is unsigned.
[Installation and verification guide](docs/getting-started/releases.md) · [Release notes and checksums](https://github.com/zwahoc/Tendo/releases/tag/v0.1.0)

## Try the demo

After installing Tendo, choose **Preview with demo data** on the welcome screen.
Explore Courses, Planner and Marks with sample records. No account or developer tools required.

> [!IMPORTANT]
> Tendo is an independent, unofficial project. TARUMT does not endorse it.
> Use it at your own risk and only with accounts you own or have explicit
> permission to use. University services can change or become unavailable.
> Verify attendance, exams and results through official TARUMT channels.

**[Jeremy Chin](https://github.com/zwahoc)** built Tendo’s desktop app, including the attendance punchcards, deadline reminders, grade planner and optional Cloud sync.

## How much do I need on the final to get an A?

Open **Marks** in the demo and find **Internet of Things**. The target is **80%**.
Coursework has already earned you **49 points** toward your overall mark, so you need
**31 more**. The final is worth 40 points. That means you need **77.5%** on the exam.

Try **80%** on the **What-if final mark** slider. The final adds 32 points, bringing
your total to **81%**, an A. Move the slider again to compare outcomes. Your saved
estimate and official results stay the same.

[How Tendo calculates grades and checks assessment thresholds](docs/user-guide/marks.md#grade-and-threshold-calculations)

## Build from source

On an Apple Silicon Mac or Windows 11 x64, install Git and Node.js 24, then run

```sh
git clone https://github.com/zwahoc/Tendo.git
cd Tendo
npm ci
npm start
```

For live access, read [Configuration](docs/getting-started/configuration.md).
An authorized TARUMT account and local request-signing configuration are
required. Source downloads omit the signing value. Contact the maintainer
privately for setup assistance. Never post credentials or keys in issues.

## Overview

Tendo turns authorized TARUMT records and locally entered academic information
into practical actions: submit attendance, understand remaining absence room,
track coursework, receive deadline reminders, and estimate the marks required for
a target grade. SQLite keeps the application usable offline. Optional Tendo Cloud
synchronizes the academic workspace through a user-selected Private Tendo Server,
while TARUMT passwords and attachment files remain on their original devices.

## Features

- **Attendance:** six-digit attendance submission, successful-receipt history,
  timetable correlation, class-level details, and optional campus network detection.
- **Monitoring:** course punchcards, explicit present/absent records, an 80%
  contact-hour threshold, and remaining lecture/tutorial/practical equivalents.
- **Planner:** a live nearest-deadline desk plus list, calendar, timetable, and
  timeline views with course-linked deadlines, three-item Deadline Desk pinning, attachments,
  status tracking, and native reminders.
- **Marks:** coursework/final weighting, expected and actual components, required-final
  calculations, TARUMT thresholds, GPA/CGPA projections, and credit exclusions.
- **Official records:** read-only current and historical TARUMT results with local
  semester labels.
- **Semesters and exams:** close a semester into a read-only archive, track official
  exams in Planner, and receive configurable desktop reminders.
- **Optional Tendo AI:** use your own Gemini key for grounded chat, briefs,
  follow-ups, and reviewed Planner changes. Connect Google Calendar per Profile
  for schedule context and reviewed changes, including recurring creation and deletion.
- **Optional Cloud:** restore Profiles on another device, synchronize academic records,
  review conflicting edits, and manage device or workspace resets.
- **Desktop lifecycle:** system-tray operation, launch at login, notification navigation,
  multiple saved accounts, and cached offline reads.

## Workspaces

| Planner | Marks |
|---|---|
| ![Tendo Planner workspace](docs/assets/tendo-planner.png) | ![Tendo Marks workspace](docs/assets/tendo-marks.png) |

## Privacy and connectivity

- **Local storage.** Tendo keeps academic records and successful attendance
  codes in SQLite. Electron `safeStorage` protects saved credentials. Treat
  the entire database and its backups as sensitive.
- **Campus network detection is off by default.** The optional status check
  sends your TARUMT session token without verifying the server certificate.
  An impersonating server could obtain your token, including during a DNS
  fallback. Leave it off to avoid this risk. Attendance works independently.
  See [General settings](docs/user-guide/attendance.md#campus-network-indicator).
- **Cloud is optional.** You choose a Supabase project. Its operator can
  access synced academic records, Profile metadata and attachment paths.
  TARUMT passwords, tokens, attendance codes and attachment files stay local.
  Read [Cloud setup](docs/getting-started/configuration.md#optional-private-cloud) before syncing.
- **AI and Calendar are optional.** Gemini receives prompts, relevant records
  and files you submit for analysis. Connected Google Calendars can supply
  event context. Review the [AI guide](docs/user-guide/tendo-ai.md) before use.

See [Security](SECURITY.md) for reporting and handling sensitive material.
A local build can embed private configuration. Review the
[building guide](docs/getting-started/building-and-signing.md) before sharing it.

## What we verified for v0.1.0

| Check | Result |
|---|---|
| Apple Silicon Mac | Verified the disk image and app signature, then launched the app copied from the disk image. |
| Windows x64 installer | [Automated installation and removal checks](https://github.com/zwahoc/Tendo/actions/runs/51988974154) passed on Windows Server 2025. |
| Sign-in on Mac | Tested local-only access and Tendo Cloud sign-in, including signing back in after a device reset. |
| Automated checks | [Tests, type checks, documentation checks and isolated Cloud database checks](https://github.com/zwahoc/Tendo/actions/runs/51988825636) passed. |

A first-time install on a separate Windows 11 PC remains unverified. The Mac download requires Apple Silicon.

## Documentation

Start with the [user and developer guides](docs/README.md), including
[installation](docs/getting-started/installation.md), [known limitations](CHANGELOG.md#known-limitations)
and [troubleshooting](docs/user-guide/troubleshooting.md).

## Project structure

```text
src/main       Electron/platform lifecycle, SQLite, TARUMT, Cloud sync, and reminders
src/preload    Typed renderer-to-main bridge
src/renderer   React Punchcard interface and demo workspace
src/shared     Shared contracts, validation, and grade calculations
tests          Unit, integration, and renderer tests
scripts        Toolchain, documentation, and packaged-app checks
supabase       Versioned hosted migrations, database tests, and schema checks
docs           Setup, usage guides, troubleshooting and grade calculations
```

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before proposing changes. Run
`npm run verify`, `npm run docs:check`, and `git diff --check` before review.

## License

Tendo is available under the [MIT License](LICENSE). Third-party dependencies
retain their own licenses. Access to TARUMT and optional services is subject
to the respective providers’ terms.
