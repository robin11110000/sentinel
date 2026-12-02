// Finds which Gemini models this key can actually use on its current tier. Never prints the key.
import { listModels } from '../src/llm.js';
import { required } from '../src/config.js';

const models = (await listModels()).filter(
  (m) => /flash|pro|gemma/i.test(m) && !/image|tts|audio|live|embedding|vision/i.test(m),
);
console.log('Candidates:', models.join(', '), '\n');

for (const m of models) {
  let status = '';
  let note = '';
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': required('GEMINI_API_KEY') },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: OK' }] }] }),
      signal: AbortSignal.timeout(20000),
    });
    const t = await r.text();
    status = r.ok ? 'WORKS ' : `HTTP ${r.status}`;
    try {
      const j = JSON.parse(t);
      note = r.ok ? (j.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim() : (j.error?.message ?? '').split('\n')[0].slice(0, 90);
    } catch {
      note = t.slice(0, 90);
    }
  } catch (e) {
    status = 'TIMEOUT';
    note = String(e).slice(0, 60);
  }
  console.log(`${status.padEnd(8)} ${m.padEnd(40)} ${note}`);
}
