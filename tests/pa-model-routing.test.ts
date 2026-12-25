import { describe, expect, it } from 'vitest';
import { escalationPaModel, initialPaModel, PA_MODEL_IDS, quotaFallbackPaModel } from '../src/main/services/pa-model-routing';

describe('Tendo AI free-model routing', () => {
  it('starts a typed request with Flash-Lite and escalates only an eligible request', () => {
    expect(initialPaModel()).toBe(PA_MODEL_IDS.ordinary);
    expect(escalationPaModel(true, [PA_MODEL_IDS.ordinary])).toBe(PA_MODEL_IDS.complex);
    expect(escalationPaModel(false, [PA_MODEL_IDS.ordinary])).toBeNull();
    expect(escalationPaModel(true, [PA_MODEL_IDS.ordinary, PA_MODEL_IDS.complex])).toBeNull();
  });

  it('uses Gemma only after daily exhaustion, opt-in, and read-only capability checks', () => {
    const base = {
      failedModel: PA_MODEL_IDS.ordinary, purpose: 'read_only' as const,
      triedModels: [PA_MODEL_IDS.ordinary], gemmaEnabled: true, estimatedInputTokens: 4_000,
    };
    expect(quotaFallbackPaModel({ ...base, failure: 'daily_limit' })).toBe(PA_MODEL_IDS.fallback);
    expect(quotaFallbackPaModel({ ...base, failure: 'minute_limit' })).toBeNull();
    expect(quotaFallbackPaModel({ ...base, failure: 'unavailable' })).toBeNull();
    expect(quotaFallbackPaModel({ ...base, failure: 'daily_limit', gemmaEnabled: false })).toBeNull();
    expect(quotaFallbackPaModel({ ...base, failure: 'daily_limit', purpose: 'action_proposal' })).toBeNull();
    expect(quotaFallbackPaModel({ ...base, failure: 'daily_limit', estimatedInputTokens: 12_001 })).toBeNull();
    expect(quotaFallbackPaModel({ ...base, failure: 'daily_limit', triedModels: [PA_MODEL_IDS.ordinary, PA_MODEL_IDS.fallback] })).toBeNull();
  });

  it('tries the unused ordinary model before Gemma when Flash reaches its daily limit', () => {
    expect(quotaFallbackPaModel({
      failedModel: PA_MODEL_IDS.complex, failure: 'daily_limit', purpose: 'read_only',
      triedModels: [PA_MODEL_IDS.complex], gemmaEnabled: true, estimatedInputTokens: 4_000,
    })).toBe(PA_MODEL_IDS.ordinary);
  });
});
