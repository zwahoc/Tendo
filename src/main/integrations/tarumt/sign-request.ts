import { createHmac } from 'node:crypto';

type Signable = string | URLSearchParams | Record<string, unknown>;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, '%20'));
  } catch {
    return value;
  }
}

export function decodedParameterString(input: Signable): string {
  if (input instanceof URLSearchParams) {
    return Array.from(input.entries())
      .map(([key, value]) => `${safeDecode(key)}=${safeDecode(value)}`)
      .join('&');
  }

  if (typeof input === 'string') {
    return input
      .split('&')
      .map((part) => {
        const [rawKey = '', rawValue = ''] = part.split('=');
        return `${safeDecode(rawKey)}=${safeDecode(rawValue)}`;
      })
      .join('&');
  }

  return Object.keys(input)
    .map((key) => `${safeDecode(key)}=${safeDecode(String(input[key] || ''))}`)
    .join('&');
}

export function signRequest(input: Signable, timestamp: string, secret: string): string {
  if (!secret) {
    throw new Error('The TARUMT request signing value is not configured.');
  }

  const stringToSign = `${decodedParameterString(input)}|${timestamp}`;
  return createHmac('sha256', secret).update(stringToSign).digest('base64');
}
