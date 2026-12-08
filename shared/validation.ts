import {
  CORNERS,
  FILL_COLORS,
  TRANSITIONS,
  WATERMARKS,
  type Corner,
  type FillColor,
  type PostSettings,
  type Transition,
  type Watermark,
} from './types';

export class ValidationError extends Error {
  constructor(message: string, readonly field?: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export const IMAGE_LIMITS = {
  maxBytes: 15 * 1024 * 1024,
  minSide: 320,
  maxSide: 6000,
  /** Limite de memória do Worker para decodificar a arte. */
  maxPixels: 10_000_000,
} as const;

export interface ImageInfo {
  type: 'jpeg' | 'png';
  mime: 'image/jpeg' | 'image/png';
  /** Dimensões já considerando a orientação EXIF. */
  width: number;
  height: number;
  orientation: number;
}

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];

function exifOrientation(b: Uint8Array, start: number, end: number): number {
  // start aponta para "Exif\0\0"
  if (end - start < 14 || b[start] !== 0x45 || b[start + 1] !== 0x78 || b[start + 2] !== 0x69 || b[start + 3] !== 0x66) return 1;
  const tiff = start + 6;
  const little = b[tiff] === 0x49;
  const r16 = (i: number) => (little ? b[i] | (b[i + 1] << 8) : u16be(b, i));
  const r32 = (i: number) => (little ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : u32be(b, i));
  const ifd = tiff + r32(tiff + 4);
  if (ifd + 2 > end) return 1;
  const count = r16(ifd);
  for (let k = 0; k < count; k++) {
    const entry = ifd + 2 + k * 12;
    if (entry + 12 > end) break;
    if (r16(entry) === 0x0112) {
      const value = r16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/** Identifica o formato real pelos bytes, não pela extensão nem pelo tipo declarado. */
export function sniffImage(bytes: Uint8Array): ImageInfo | null {
  if (
    bytes.length > 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a &&
    bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52
  ) {
    return { type: 'png', mime: 'image/png', width: u32be(bytes, 16), height: u32be(bytes, 20), orientation: 1 };
  }

  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let i = 2;
    let orientation = 1;
    while (i + 4 <= bytes.length) {
      if (bytes[i] !== 0xff) return null;
      let marker = bytes[i + 1];
      while (marker === 0xff && i + 2 < bytes.length) {
        i++;
        marker = bytes[i + 1];
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) return null;
      const len = u16be(bytes, i + 2);
      if (len < 2) return null;
      if (marker === 0xe1) orientation = exifOrientation(bytes, i + 4, Math.min(bytes.length, i + 2 + len));
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (i + 9 > bytes.length) return null;
        const height = u16be(bytes, i + 5);
        const width = u16be(bytes, i + 7);
        const swap = orientation >= 5;
        return {
          type: 'jpeg',
          mime: 'image/jpeg',
          width: swap ? height : width,
          height: swap ? width : height,
          orientation,
        };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Valida formato real, peso e dimensões antes de qualquer processamento. */
export function validateImage(bytes: Uint8Array): ImageInfo {
  if (bytes.length === 0) throw new ValidationError('O arquivo está vazio. Escolha a imagem novamente.', 'image');
  if (bytes.length > IMAGE_LIMITS.maxBytes) {
    throw new ValidationError(
      `A imagem tem ${(bytes.length / 1048576).toFixed(1)} MB. O limite é 15 MB; exporte em JPG com qualidade menor.`,
      'image',
    );
  }
  const info = sniffImage(bytes);
  if (!info) {
    throw new ValidationError('O arquivo não é um JPG ou PNG válido. Exporte a arte em JPG ou PNG e envie de novo.', 'image');
  }
  const { width, height } = info;
  if (!width || !height) throw new ValidationError('Não foi possível ler as dimensões da imagem.', 'image');
  if (Math.min(width, height) < IMAGE_LIMITS.minSide) {
    throw new ValidationError(
      `A imagem tem ${width} × ${height} px. Use pelo menos ${IMAGE_LIMITS.minSide} px no menor lado para ficar nítida na TV.`,
      'image',
    );
  }
  if (Math.max(width, height) > IMAGE_LIMITS.maxSide || width * height > IMAGE_LIMITS.maxPixels) {
    throw new ValidationError(
      `A imagem tem ${width} × ${height} px. Reduza para no máximo ${IMAGE_LIMITS.maxSide} px no maior lado e 10 megapixels.`,
      'image',
    );
  }
  return info;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], field: string, label: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  throw new ValidationError(`Escolha uma opção válida em “${label}”.`, field);
}

function numberIn(value: unknown, min: number, max: number, field: string, message: string, integer = true): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw new ValidationError(message, field);
  return n;
}

function instant(value: unknown, field: string, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') throw new ValidationError(`Data inválida em “${label}”.`, field);
  const ms = Date.parse(value);
  // Exige fuso explícito para não depender do relógio de quem enviou.
  if (!Number.isFinite(ms) || !/(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new ValidationError(`Data inválida em “${label}”.`, field);
  }
  return new Date(ms).toISOString();
}

/** Valida os campos editáveis de uma publicação. */
export function parseSettings(input: Record<string, unknown>): PostSettings {
  const title = typeof input.title === 'string' ? input.title.trim().replace(/\s+/g, ' ') : '';
  if (!title) throw new ValidationError('Dê um título interno para encontrar a publicação na fila.', 'title');
  if (title.length > 120) throw new ValidationError('Use no máximo 120 caracteres no título.', 'title');

  const starts_at = instant(input.starts_at, 'starts_at', 'Início');
  const ends_at = instant(input.ends_at, 'ends_at', 'Término');
  if (starts_at && ends_at && Date.parse(ends_at) <= Date.parse(starts_at)) {
    throw new ValidationError('O término precisa ser depois do início.', 'ends_at');
  }

  return {
    title,
    seconds: numberIn(input.seconds, 3, 120, 'seconds', 'O tempo de exibição deve ficar entre 3 e 120 segundos.'),
    transition: pick<Transition>(input.transition, TRANSITIONS, 'transition', 'Transição'),
    transition_ms: numberIn(input.transition_ms, 0, 2000, 'transition_ms', 'A duração da transição deve ficar entre 0 e 2 segundos.'),
    starts_at,
    ends_at,
    watermark: pick<Watermark>(input.watermark, WATERMARKS, 'watermark', 'Marca-d’água'),
    watermark_corner: pick<Corner>(input.watermark_corner, CORNERS, 'watermark_corner', 'Canto'),
    watermark_width: numberIn(input.watermark_width, 6, 30, 'watermark_width', 'A largura da marca-d’água deve ficar entre 6% e 30%.', false),
    watermark_opacity: numberIn(input.watermark_opacity, 0.2, 1, 'watermark_opacity', 'A opacidade deve ficar entre 20% e 100%.', false),
    fill_color: pick<FillColor>(input.fill_color, FILL_COLORS, 'fill_color', 'Cor das laterais'),
  };
}

export const TRANSITION_LABEL: Record<Transition, string> = {
  cut: 'Corte direto',
  fade: 'Dissolver',
  'slide-left': 'Deslizar da esquerda',
  'slide-right': 'Deslizar da direita',
};

export const CORNER_LABEL: Record<Corner, string> = {
  'top-left': 'Superior esquerdo',
  'top-right': 'Superior direito',
  'bottom-left': 'Inferior esquerdo',
  'bottom-right': 'Inferior direito',
};

export const WATERMARK_LABEL: Record<Watermark, string> = {
  off: 'Desligada',
  white: 'Logo branca',
  color: 'Logo colorida',
};
