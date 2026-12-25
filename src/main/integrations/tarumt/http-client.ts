import https from 'node:https';
import { TarumtError } from './errors';

interface HttpRequestOptions {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  rejectUnauthorized?: boolean;
}

export interface HttpResponse<T> {
  status: number;
  data: T;
}

function parseJson<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new TarumtError(
      'PARSING',
      'TARUMT returned a response Tendo could not understand.',
      'The upstream response was not valid JSON.',
    );
  }
}

function requestText({
  method,
  url,
  headers,
  body,
  timeoutMs = 15_000,
  rejectUnauthorized = true,
}: HttpRequestOptions): Promise<HttpResponse<string>> {
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method,
        headers,
        rejectUnauthorized,
      },
      (response) => {
        const chunks: Buffer[] = [];

        response.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        response.on('end', () => {
          const status = response.statusCode ?? 0;
          const raw = Buffer.concat(chunks).toString('utf8');

          if (status < 200 || status >= 300) {
            reject(
              new TarumtError(
                'UPSTREAM_REJECTION',
                'TARUMT rejected the request.',
                `Upstream returned HTTP ${status}.`,
              ),
            );
            return;
          }

          resolve({ status, data: raw });
        });
      },
    );

    request.setTimeout(timeoutMs, () => {
      request.destroy(new TarumtError('TIMEOUT', 'TARUMT took too long to respond.'));
    });

    request.on('error', (error) => {
      if (error instanceof TarumtError) {
        reject(error);
        return;
      }

      reject(
        new TarumtError(
          'CONNECTIVITY',
          'Tendo could not reach TARUMT.',
          error.message,
        ),
      );
    });

    if (body) request.write(body);
    request.end();
  });
}

export async function requestJson<T>(options: HttpRequestOptions): Promise<HttpResponse<T>> {
  const response = await requestText(options);
  return { status: response.status, data: parseJson<T>(response.data) };
}

/** Perform a request where only HTTP reachability matters; the body may be HTML or plain text. */
export async function requestStatus(options: HttpRequestOptions): Promise<number> {
  return (await requestText(options)).status;
}
