// Check the files that could go into a source export. Never traverse the private
// Git database, ignored developer credentials or local application data.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { encoding: 'utf8' }).split('\0').filter(Boolean);
const ignored = execFileSync('git', ['ls-files', '-z', '--cached', '--ignored', '--exclude-per-directory=.gitignore'],
  { encoding: 'utf8' }).split('\0').filter((file) => file && existsSync(file));
if (ignored.length) throw new Error('Tracked files match private or generated file rules. Check git ls-files -ci --exclude-per-directory=.gitignore');

const snapshot = mkdtempSync(join(tmpdir(), 'tendo-scan-'));
try {
  for (const file of files) {
    if (!existsSync(file)) continue;
    if (!lstatSync(file).isFile()) throw new Error('Review links or submodules before scanning.');
    const target = join(snapshot, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
  execFileSync('gitleaks', ['dir', '--redact=100', '--no-banner', snapshot], { stdio: 'inherit' });
} finally {
  rmSync(snapshot, { recursive: true, force: true });
}
