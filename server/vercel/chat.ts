import { publicChatHandler, sendJson, type Req, type Res } from '../handlers.js';

// Simple per-instance rate limit to protect the free Gemini quota on the public site.
const hits = new Map<string, number[]>();
export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' });
  const ip = String(req.headers['x-forwarded-for'] ?? 'anon').split(',')[0].trim();
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 6) return sendJson(res, 429, { error: 'Slow down — max 6 questions per minute' });
  hits.set(ip, [...recent, now]);
  return publicChatHandler(req, res);
}
