import { createContext, useContext } from 'react';
import type { AppResult } from '../shared/contracts';

export const PaReviewExecutionContext = createContext<((text: string | null) => void) | null>(null);

export function usePaReviewExecution() {
  const progress = useContext(PaReviewExecutionContext);
  return async function run<T>(text: string, apply: () => Promise<AppResult<T>>, close: () => void): Promise<AppResult<T>> {
    close();
    progress?.(text);
    try { return await apply(); }
    catch { return { ok: false, code: 'CONNECTIVITY',
      message: 'Tendo could not confirm the result of this Apply request. Check the affected record before retrying.' }; }
    finally { progress?.(null); }
  };
}
