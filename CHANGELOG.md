# Changelog

All notable changes to Tendo will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Security

- Campus network detection now requires local consent for each Profile.
  Leaving it off skips the status request and DNS fallback. Attendance
  submission remains available.
- Replaced identifying fixtures, expanded local file exclusions and added
  automated secret scanning and production dependency auditing.
- Updated Zod, Electron, Vite, Vitest and compatible transitive dependencies.

### Added

- Apple Silicon DMGs and per-user Windows x64 Inno Setup installers with checksums, runtime
  notices and a manual GitHub draft release workflow.
- Per-download checks for unexpected files and signing configuration.
  The Mac AI smoke test uses in-memory storage to avoid Keychain prompts.

- Optional Tendo AI with local Profile chats, saved preferences, briefs,
  follow-ups, an inbox, and reviewed changes to Planner, Marks, and settings.
- Google Calendar OAuth and reconnect, fresh schedule reads, and reviewed event
  creation, movement, and deletion. Schedule Plans support flexible sessions and
  fixed recurring events.
- Notice, PDF, and screenshot intake that can propose updates to existing Planner items.
- Semester Workspaces with a read-only archive and a new-session handoff.
- Official exams inside Planner, including cached venue and seating details.
- Configurable Planner, attendance, and exam desktop alerts, plus reusable toasts.
- Explicit official-exam tracking in Planner with sealed TARUMT details,
  combined colliding reminders, and per-item notification text.
- One header action to refresh attendance, timetable, exams, and official
  results for the current Profile.
- TARUMT daily punch count in the Courses greeting.
- Local-first multi-account attendance, timetable, Planner, Marks, and official-results workflows.
- Punchcard interface with light and dark themes, keyboard-accessible dialogs, and page handbooks.
- Successful attendance receipts, full history, course monitoring, and 80% contact-hour calculations.
- Account-scoped macOS and Windows attendance and academic-deadline notifications.
- Custom Tendo application and platform tray icons.
- Windows x64 packaging, system-tray lifecycle, native notification identity,
  simplified window chrome, and Squirrel installer support.

- Optional Supabase Cloud accounts, workspace isolation, Profile import, durable sync,
  Realtime-assisted recovery, conflict review, source selection, and reset controls.
- Device-only and everywhere Profile removal with typed student-ID confirmation.
- General settings and an anonymous Profile/Cloud handbook.

### Fixed

- Keep published result history visible across semester changes and prevent
  refreshes from overwriting confirmed semester identifiers.
- Display Calendar descriptions as readable text in cited sources and let users
  mark all delivered PA inbox entries as read without cancelling pending reminders.

### Documentation

- Reconciled macOS and Windows setup, packaging, CI, data ownership and schema references
  for source contributors.
- Distinguished implementation from historical test reports and remaining live checks.
- Recorded merged-code gaps for account-switch latency and receipt time display.

### Known limitations

- macOS on Apple Silicon remains the actively tested platform; Windows x64 packaging and automated smoke coverage are now available.
- Live behavior depends on authorized TARUMT access and the documented upstream contracts.
- Google Classroom, email reminders, advanced
  repeat/resit modeling, and the web/PWA companion are not implemented.
- Physical cross-platform Cloud validation and native Windows notification checks remain.
- Some Tendo AI workflows still need live-provider and physical Windows testing.
  Moving a recurring Calendar event, wider distribution signing, and an in-app
  SQLite backup export are not implemented.

[Unreleased]: https://github.com/zwahoc/Tendo/commits/main
