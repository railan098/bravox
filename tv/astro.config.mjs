import { defineConfig } from 'astro/config';

// Página leve da TV: HTML e CSS estáticos + player ES5 escrito à mão.
// Sem React, sem Next e sem SDK do Supabase no navegador da televisão.
export default defineConfig({
  base: '/tv',
  trailingSlash: 'ignore',
  build: { format: 'directory', inlineStylesheets: 'always' },
  compressHTML: true,
});
