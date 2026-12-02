import { config, required } from './config.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

function headers() {
  // Key goes in a header, never in the URL query string
  return { 'content-type': 'application/json', 'x-goog-api-key': required('GEMINI_API_KEY') };
}

export async function listModels(): Promise<string[]> {
  const r = await fetch(`${BASE}/models?pageSize=200`, { headers: headers() });
  if (!r.ok) throw new Error(`Gemini listModels failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  return (j.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
}

// Models verified to work on the free tier for this key (2026-12-03, see scripts/probe-models.ts).
// Tried in order; a busy (503), rate-limited (429) or slow model falls through to the next one.
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite-preview'];

export function modelChain(): string[] {
  return config.geminiModel ? [config.geminiModel, ...FALLBACK_MODELS.filter((m) => m !== config.geminiModel)] : FALLBACK_MODELS;
}

export let lastModelUsed = '';

export async function generate(prompt: string, opts: { system?: string; json?: boolean; timeoutMs?: number } = {}): Promise<string> {
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2, ...(opts.json ? { responseMimeType: 'application/json' } : {}) },
  };
  if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };

  const errors: string[] = [];
  for (const model of modelChain()) {
    try {
      const r = await fetch(`${BASE}/models/${model}:generateContent`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
      });
      if (!r.ok) {
        errors.push(`${model}: HTTP ${r.status}`);
        if ([429, 500, 503, 404].includes(r.status)) continue; // try the next model
        throw new Error(`Gemini error (${model}): HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      }
      const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      lastModelUsed = model;
      return j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('Gemini error')) throw e;
      errors.push(`${model}: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  throw new Error(`All Gemini models unavailable — ${errors.join('; ')}`);
}
