import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/atkinson-hyperlegible/latin-400.css';
import '@fontsource/atkinson-hyperlegible/latin-700.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Painel de ofertas — Mercearia Bravox',
  description: 'Publicação de ofertas na TV da Mercearia Bravox',
  robots: { index: false, follow: false },
  icons: { icon: '/admin/brand/bravox-colorida.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#D8382A',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
