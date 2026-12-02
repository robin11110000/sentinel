// Verifies the Gemini key works without ever printing it.
import { generate, modelChain, lastModelUsed } from '../src/llm.js';

console.log('Model chain:', modelChain().join(' → '));
const t = Date.now();
const reply = await generate('Reply with exactly: SENTINEL ONLINE');
console.log(`Reply from ${lastModelUsed} in ${Date.now() - t}ms: ${reply.trim()}`);
