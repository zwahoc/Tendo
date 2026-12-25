# Contributing to Tendo

Contributions are welcome. You can run Tendo's demo and automated tests
without a TARUMT account or access to private services. Small fixes to
documentation, accessibility and synthetic tests are good starting points.

## Before contributing

- Use only TARUMT accounts that you own or are explicitly authorized to operate.
- Never commit real credentials, session tokens, signing material, device identifiers,
  student records, attendance codes, HAR captures, or local databases.
- Use the demo workspace for screenshots, tests, and UI examples.
- Read the [user guides](./docs/README.md) and [security policy](./SECURITY.md) first.

## Development setup

Follow the [installation guide](./docs/getting-started/installation.md) and
[configuration guide](./docs/getting-started/configuration.md). Tendo requires
Node.js 24 and npm.

```sh
npm ci
npm run verify
npm start
```

## Working agreement

1. Create a focused branch from the latest default branch.
2. Keep behavioral changes, data migrations, and documentation changes coherent.
3. Add or update tests for changed behavior.
4. Preserve account isolation and the main-process boundary for credentials and
   TARUMT integration details.
5. Update the affected user guide and changelog when behavior changes.
6. Check your Git author and committer email before submitting. Use a verified
   GitHub noreply address if you prefer to keep your email private.
7. Identify the source and license of new assets or third-party code. Include
   required notices and only contribute material you have permission to share.

Before requesting review, run:

```sh
npm run verify
npm run docs:check
git diff --check
```

For a local privacy check, install [Gitleaks](https://github.com/gitleaks/gitleaks)
8.30.1 and run `npm run scan:secrets`. This checks the working files, including
unignored additions, with redacted output. Review staged changes and screenshots
yourself. A clean scan cannot rule out student data or prior commits.
Run `npm audit --omit=dev` and `npm audit` when changing dependencies.

The CI workflow includes Ubuntu verification plus Windows installer and ad-hoc signed
macOS disk image jobs. CI also runs the Cloud database suite on an isolated runner.
To run it locally, use `npm run cloud:start:local`
and `npm run cloud:verify:local` with a Docker-compatible runtime. Only the local
test database is reset by that verification command. Review migrations before
any linked-project push, and never edit a migration that has already shipped.

For packaging changes, also run the applicable flow from
[Building and signing](./docs/getting-started/building-and-signing.md).

## Interface contributions

- Preserve the Punchcard identity and the existing styles in `src/renderer/styles.css`.
- Keep every workflow usable with a keyboard and visible focus.
- Do not introduce horizontal page or dialog scrolling.
- Respect reduced-motion preferences.
- Use synthetic demo data for visual QA.
- Include before-and-after captures when a change materially affects layout.

To regenerate the committed documentation screenshots from an isolated packaged
demo workspace:

```sh
TENDO_SKIP_MAC_SIGNING=true npm run package
npm run docs:capture
```

The screenshot capture script currently targets the macOS Apple Silicon package.
Do not assume it captures a Windows build. The installer smoke test installs and
uninstalls Tendo, so run it on a disposable Windows account or CI machine.

## TARUMT integration changes

Use authorized accounts and synthetic test data. Keep sensitive operations
in the main process. Submit behavior tests without real traffic, request
transcripts, credentials or student data. Report security issues privately.

## Reporting defects

Ordinary defects may be reported through the repository's issue tracker.
Do not include secrets or personal academic data. Follow [SECURITY.md](./SECURITY.md)
for credential exposure, authorization problems, or other sensitive findings.
