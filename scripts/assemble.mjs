// Junta os builds em dist/: /admin (Next estático) e /tv (Astro).
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
if (!existsSync('admin/out') || !existsSync('tv/dist')) throw new Error('Rode os builds do admin e da TV antes.');
cpSync('admin/out', 'dist/admin', { recursive: true });
cpSync('tv/dist', 'dist/tv', { recursive: true });

writeFileSync(
  'dist/_headers',
  [
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: same-origin',
    '',
    '/admin/*',
    '  X-Frame-Options: DENY',
    "  Content-Security-Policy: frame-ancestors 'none'",
    '  Cache-Control: no-cache',
    '',
    '/admin/_next/static/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/tv/player.js',
    '  Cache-Control: no-cache',
    '',
  ].join('\n'),
);
console.log('dist/ montado.');
