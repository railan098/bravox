import type { Corner, PostSettings } from './types';

/** Resolução nativa da Philco PTV32N5SE10HVA. */
export const OUTPUT_WIDTH = 1366;
export const OUTPUT_HEIGHT = 768;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Encaixa a arte inteira no quadro 16:9, sem cortar nada.
 * Artes verticais ganham faixas laterais; panorâmicas, faixas acima e abaixo.
 */
export function fitContain(srcWidth: number, srcHeight: number, boxWidth = OUTPUT_WIDTH, boxHeight = OUTPUT_HEIGHT): Rect {
  const scale = Math.min(boxWidth / srcWidth, boxHeight / srcHeight);
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));
  return {
    x: Math.floor((boxWidth - width) / 2),
    y: Math.floor((boxHeight - height) / 2),
    width,
    height,
  };
}

/** Margem entre a marca-d'água e as bordas da tela. */
export function watermarkMargin(boxWidth = OUTPUT_WIDTH): number {
  return Math.max(24, Math.round(boxWidth * 0.025));
}

/**
 * Posição da marca-d'água. A largura é uma porcentagem da largura da tela
 * e a altura segue a proporção original da logo.
 */
export function watermarkRect(
  corner: Corner,
  widthPct: number,
  logoWidth: number,
  logoHeight: number,
  boxWidth = OUTPUT_WIDTH,
  boxHeight = OUTPUT_HEIGHT,
): Rect {
  const margin = watermarkMargin(boxWidth);
  const width = Math.max(8, Math.round((boxWidth * widthPct) / 100));
  const height = Math.max(4, Math.round((width * logoHeight) / logoWidth));
  const left = corner === 'top-left' || corner === 'bottom-left';
  const top = corner === 'top-left' || corner === 'top-right';
  return {
    x: left ? margin : boxWidth - margin - width,
    y: top ? margin : boxHeight - margin - height,
    width,
    height,
  };
}

export interface Composition {
  image: Rect;
  watermark: Rect | null;
}

/** Composição usada tanto na prévia do admin quanto no JPG final do servidor. */
export function composition(
  src: { width: number; height: number },
  post: Pick<PostSettings, 'watermark' | 'watermark_corner' | 'watermark_width'>,
  logo: { width: number; height: number } | null,
  boxWidth = OUTPUT_WIDTH,
  boxHeight = OUTPUT_HEIGHT,
): Composition {
  return {
    image: fitContain(src.width, src.height, boxWidth, boxHeight),
    watermark:
      post.watermark === 'off' || !logo
        ? null
        : watermarkRect(post.watermark_corner, post.watermark_width, logo.width, logo.height, boxWidth, boxHeight),
  };
}

/** Dimensões das logos oficiais incluídas em assets/. */
export const LOGO_SIZE = {
  white: { width: 508, height: 131 },
  color: { width: 172, height: 161 },
} as const;
