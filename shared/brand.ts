import type { FillColor } from './types';

/** Paleta extraída da logo colorida da Mercearia Bravox. */
export const BRAND = {
  tomato: '#D8382A',
  orange: '#F39A1E',
  charcoal: '#26272B',
  shelf: '#F5F6F8',
  paper: '#FFFFFF',
  live: '#1E8449',
} as const;

export const FILL_HEX: Record<FillColor, string> = {
  tomato: BRAND.tomato,
  orange: BRAND.orange,
  charcoal: BRAND.charcoal,
  white: BRAND.paper,
};

export const FILL_LABEL: Record<FillColor, string> = {
  tomato: 'Vermelho-tomate',
  orange: 'Laranja Bravox',
  charcoal: 'Carvão',
  white: 'Branco',
};

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
