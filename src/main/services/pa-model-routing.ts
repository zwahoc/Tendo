export const PA_MODEL_IDS = {
  ordinary: 'gemini-3.5-flash-lite',
  complex: 'gemini-3.8-flash',
  fallback: 'gemma-4-26b-a4b-it',
} as const;

export type PaModelId = typeof PA_MODEL_IDS[keyof typeof PA_MODEL_IDS];
export type PaRequestPurpose = 'read_only' | 'action_proposal';
export type PaModelFailure = 'daily_limit' | 'minute_limit' | 'unavailable' | 'other';

export interface PaFallbackContext {
  failedModel: PaModelId;
  failure: PaModelFailure;
  purpose: PaRequestPurpose;
  triedModels: readonly PaModelId[];
  gemmaEnabled: boolean;
  estimatedInputTokens: number;
}

// Routing starts with a real Flash-Lite attempt, not a separate classifier call.
export function initialPaModel(): PaModelId {
  return PA_MODEL_IDS.ordinary;
}

export function escalationPaModel(requested: boolean, triedModels: readonly PaModelId[]): PaModelId | null {
  if (!requested || triedModels.includes(PA_MODEL_IDS.complex)) return null;
  return PA_MODEL_IDS.complex;
}

// The Gemma limit observed on the owner's free project is 16K input tokens
// per minute. Leave room for tool results and concurrent work.
export const MAX_GEMMA_INPUT_TOKENS = 12_000;

export function quotaFallbackPaModel(context: PaFallbackContext): PaModelId | null {
  if (context.failure !== 'daily_limit') return null;
  if (context.failedModel === PA_MODEL_IDS.complex && !context.triedModels.includes(PA_MODEL_IDS.ordinary)) {
    return PA_MODEL_IDS.ordinary;
  }
  if (!context.gemmaEnabled || context.purpose !== 'read_only') return null;
  if (context.estimatedInputTokens > MAX_GEMMA_INPUT_TOKENS) return null;
  return context.triedModels.includes(PA_MODEL_IDS.fallback) ? null : PA_MODEL_IDS.fallback;
}
