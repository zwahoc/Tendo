import type { AppErrorCode, AppFailure } from '../../../shared/contracts';

export class TarumtError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
    public readonly safeDetails?: string,
  ) {
    super(message);
    this.name = 'TarumtError';
  }
}

export function toAppFailure(error: unknown): AppFailure {
  if (error instanceof TarumtError) {
    return {
      ok: false,
      code: error.code,
      message: error.message,
      details: error.safeDetails,
    };
  }

  return {
    ok: false,
    code: 'INTERNAL',
    message: 'Tendo could not complete that action.',
  };
}
