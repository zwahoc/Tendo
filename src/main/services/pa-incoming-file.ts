import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';

export type PaIncomingMime = 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';

export function detectPaIncomingMime(bytes: Uint8Array, filename: string): PaIncomingMime | null {
  const extension = extname(filename).toLocaleLowerCase();
  const prefix = Buffer.from(bytes.subarray(0, 16));
  if (extension === '.pdf' && prefix.toString('latin1').startsWith('%PDF-')) return 'application/pdf';
  if (extension === '.png' && prefix.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (['.jpg', '.jpeg'].includes(extension) && prefix.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (extension === '.webp' && prefix.toString('ascii', 0, 4) === 'RIFF'
    && prefix.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function loadPaIncomingFile(path: string): Promise<{
  filename: string; mimeType: PaIncomingMime; bytes: Uint8Array;
}> {
  const filename = basename(path);
  const details = await stat(path);
  if (!details.isFile() || details.size === 0 || details.size > 8 * 1024 * 1024) {
    throw new Error('Choose one PDF or screenshot smaller than 8 MB.');
  }
  const bytes = await readFile(path);
  if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) {
    throw new Error('Choose one PDF or screenshot smaller than 8 MB.');
  }
  const mimeType = detectPaIncomingMime(bytes, filename);
  if (!mimeType) throw new Error('Choose a PDF, PNG, JPEG, or WebP file with matching contents.');
  return { filename, mimeType, bytes };
}
