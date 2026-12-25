// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectPaIncomingMime, loadPaIncomingFile } from '../src/main/services/pa-incoming-file';

describe('incoming PDF and screenshot file checks', () => {
  it('accepts an actual PNG chosen from disk', async () => {
    const path = fileURLToPath(new URL('../assets/tendo-app-icon.png', import.meta.url));
    const file = await loadPaIncomingFile(path);
    expect(file.mimeType).toBe('image/png');
    expect(file.bytes.length).toBeGreaterThan(8);
  });

  it('rejects a mismatched extension or unknown file type', () => {
    expect(detectPaIncomingMime(Buffer.from('%PDF-1.4\n'), 'notice.pdf')).toBe('application/pdf');
    expect(detectPaIncomingMime(Buffer.from('%PDF-1.4\n'), 'notice.png')).toBeNull();
    expect(detectPaIncomingMime(Buffer.from('not an image'), 'image.png')).toBeNull();
  });
});
