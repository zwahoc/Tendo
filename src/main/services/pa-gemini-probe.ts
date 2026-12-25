import { PA_MODEL_IDS } from './pa-model-routing';

export type PaProbeResult =
  | { ok: true; modelId: string }
  | { ok: false; reason: 'missing_key' | 'rejected_key' | 'rate_limited' | 'unavailable' | 'network'; message: string };

type FetchLike = typeof fetch;

// Use one small generation rather than models.list, which can succeed even
// when a project cannot generate content. Never put the key in a URL or error.
export async function probeGeminiKey(key: string | null, request: FetchLike = fetch): Promise<PaProbeResult> {
  if (!key?.trim()) return { ok: false, reason: 'missing_key', message: 'Add a Gemini API key first.' };
  const modelId = PA_MODEL_IDS.ordinary;
  try {
    const response = await request(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key.trim() },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Reply with OK.' }] }],
        generationConfig: { maxOutputTokens: 64 },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: 'rejected_key', message: 'Google rejected this key or project access.' };
    }
    if (response.status === 429) {
      return { ok: false, reason: 'rate_limited', message: 'This project has reached a Gemini rate limit. Try again later.' };
    }
    if (!response.ok) {
      return { ok: false, reason: 'unavailable', message: 'Gemini could not complete the connection check.' };
    }
    const payload = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim();
    return text
      ? { ok: true, modelId }
      : { ok: false, reason: 'unavailable', message: 'Gemini returned no text for the connection check.' };
  } catch {
    return { ok: false, reason: 'network', message: 'Gemini could not be reached. Check your connection and try again.' };
  }
}
