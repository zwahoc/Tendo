# Pull request

## Summary

Describe the user-visible or engineering outcome of this change.

## Verification

- [ ] `npm run verify`
- [ ] `npm run docs:check`
- [ ] `npm run scan:secrets` and manual review of fixtures and screenshots
- [ ] `git diff --check`
- [ ] Relevant packaged-app or live checks completed, when applicable

## Data and integration safety

- [ ] No credentials, tokens, signing values, attendance codes, HAR captures,
      personal records, local databases, or personal absolute paths are included
- [ ] TARUMT changes use authorized access and synthetic test data
- [ ] Account isolation and renderer/main-process boundaries remain intact

## Interface review

- [ ] Keyboard operation, visible focus, reduced motion, and dialog behavior were checked
- [ ] No horizontal page or dialog scrolling was introduced
- [ ] Screenshots use only synthetic demo data

## Documentation

List the user guide or changelog entries
updated with this change. Write “Not applicable” when behavior did not change.
