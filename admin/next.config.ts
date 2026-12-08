import path from 'node:path';
import type { NextConfig } from 'next';

// Exportação estática: o admin é só HTML/JS/CSS servido pelo Worker em /admin.
// Toda leitura e escrita passa pela API /api do mesmo Worker.
const config: NextConfig = {
  output: 'export',
  basePath: '/admin',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  // Permite importar ../shared (layout, validação e estados usados também pelo Worker).
  turbopack: { root: path.join(import.meta.dirname, '..') },
  outputFileTracingRoot: path.join(import.meta.dirname, '..'),
};

export default config;
