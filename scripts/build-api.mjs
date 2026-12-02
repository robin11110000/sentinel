// Bundles the public, read-only Vercel functions (server/vercel/*.ts) into self-contained api/*.js.
// Owner endpoints (server/owner.ts) are intentionally NOT bundled — they never reach Vercel.
import { build } from 'esbuild';
import { readdirSync, mkdirSync, rmSync } from 'node:fs';

const entries = readdirSync('server/vercel').filter((f) => f.endsWith('.ts')).map((f) => `server/vercel/${f}`);
rmSync('api', { recursive: true, force: true });
mkdirSync('api', { recursive: true });
await build({
  entryPoints: entries,
  outdir: 'api',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  minify: false,
  legalComments: 'none',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
