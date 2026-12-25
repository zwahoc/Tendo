import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const ignoredDirectories = new Set([
  '.git',
  '.claude',
  '.codex',
  '.impeccable',
  'node_modules',
  'out',
]);

function markdownFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...markdownFiles(target));
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(target);
  }
  return files;
}

function lineNumber(text, offset) {
  return text.slice(0, offset).split('\n').length;
}

const failures = [];
const obsoleteReferences = [
  'docs/product-requirements.md',
  'docs/implementation-roadmap.md',
  'docs/implementation-status.md',
  'docs/design-principles.md',
  'docs/system-architecture.md',
  'docs/data-model.md',
  'docs/technology-stack.md',
  'docs/attendance-history-specification.md',
  'docs/notification-specification.md',
  'docs/tarumt-integration-contract.md',
  'docs/existing-system-workflows.md',
  'docs/reference-retirement-checklist.md',
  'docs/tar-umt-grading-scale.md',
];

for (const file of markdownFiles(root)) {
  const relativeFile = path.relative(root, file);
  const text = readFileSync(file, 'utf8');

  if (!text.endsWith('\n')) failures.push(`${relativeFile} must end with a newline`);
  if (text.includes('\t')) failures.push(`${relativeFile} contains a tab character`);
  const markdownH1Count = text.split('\n').filter((line) => line.startsWith('# ')).length;
  const htmlH1Count = [...text.matchAll(/<h1(?:\s[^>]*)?>/g)].length;
  if (markdownH1Count + htmlH1Count !== 1) {
    failures.push(`${relativeFile} must contain exactly one level-one heading`);
  }

  for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const rawTarget = match[1].trim().replace(/^<|>$/g, '');
    const target = rawTarget.split('#')[0];
    if (!target || /^(?:https?:|mailto:)/.test(target)) continue;
    const resolved = path.resolve(path.dirname(file), decodeURIComponent(target));
    if (!existsSync(resolved)) {
      failures.push(`${relativeFile}:${lineNumber(text, match.index)} broken link: ${rawTarget}`);
    }
  }

  for (const match of text.matchAll(/<(?:img|a)\s+[^>]*(?:src|href)="([^"]+)"[^>]*>/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^(?:https?:|mailto:|data:)/.test(target)) continue;
    const resolved = path.resolve(path.dirname(file), decodeURIComponent(target));
    if (!existsSync(resolved)) {
      failures.push(`${relativeFile}:${lineNumber(text, match.index)} broken HTML link: ${match[1]}`);
    }
  }

  for (const match of text.matchAll(/\/Users\/[A-Za-z0-9._-]+\//g)) {
    failures.push(`${relativeFile}:${lineNumber(text, match.index)} contains a personal absolute path`);
  }

  for (const match of text.matchAll(/TAR UMT/g)) {
    failures.push(`${relativeFile}:${lineNumber(text, match.index)} uses displayed “TAR UMT”; use “TARUMT”`);
  }

  for (const obsolete of obsoleteReferences) {
    const index = text.indexOf(obsolete);
    if (index >= 0) failures.push(`${relativeFile}:${lineNumber(text, index)} references obsolete path: ${obsolete}`);
  }
}

if (failures.length > 0) {
  console.error('Documentation check failed:\n');
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exitCode = 1;
} else {
  console.log('Documentation links, paths, and terminology passed.');
}
