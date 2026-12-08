import { FILL_HEX, hexToRgb } from './brand';
import { composition, OUTPUT_HEIGHT, OUTPUT_WIDTH, type Rect } from './layout';
import type { PostSettings } from './types';

/** Imagem RGBA não premultiplicada, compatível com ImageData. */
export interface Raster {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Redimensiona em duas passadas separáveis com filtro triangular cujo suporte
 * acompanha a redução (equivalente ao "bilinear com antialias").
 * Trabalha com alfa premultiplicado para não escurecer as bordas de PNGs.
 */
export function resize(src: Raster, dstWidth: number, dstHeight: number): Raster {
  const premul = premultiply(src);
  const horizontal = resampleAxis(premul, src.width, src.height, dstWidth, true);
  const both = resampleAxis(horizontal, dstWidth, src.height, dstHeight, false);
  return { data: both, width: dstWidth, height: dstHeight };
}

function premultiply(src: Raster): Uint8ClampedArray {
  const { data } = src;
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      opaque = false;
      break;
    }
  }
  if (opaque) return data;
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    out[i] = (data[i] * a + 127) / 255;
    out[i + 1] = (data[i + 1] * a + 127) / 255;
    out[i + 2] = (data[i + 2] * a + 127) / 255;
    out[i + 3] = a;
  }
  return out;
}

interface Weights {
  start: Int32Array;
  count: Int32Array;
  weights: Float32Array;
  stride: number;
}

function buildWeights(srcSize: number, dstSize: number): Weights {
  const scale = srcSize / dstSize;
  const support = Math.max(1, scale);
  const stride = Math.ceil(support * 2) + 2;
  const start = new Int32Array(dstSize);
  const count = new Int32Array(dstSize);
  const weights = new Float32Array(dstSize * stride);
  for (let d = 0; d < dstSize; d++) {
    const center = (d + 0.5) * scale - 0.5;
    const lo = Math.max(0, Math.floor(center - support) + 1);
    const hi = Math.min(srcSize - 1, Math.ceil(center + support) - 1);
    let total = 0;
    let n = 0;
    for (let s = lo; s <= hi && n < stride; s++, n++) {
      const w = Math.max(0, 1 - Math.abs(s - center) / support);
      weights[d * stride + n] = w;
      total += w;
    }
    if (total <= 0) {
      const nearest = Math.min(srcSize - 1, Math.max(0, Math.round(center)));
      start[d] = nearest;
      count[d] = 1;
      weights[d * stride] = 1;
      continue;
    }
    for (let k = 0; k < n; k++) weights[d * stride + k] /= total;
    start[d] = lo;
    count[d] = n;
  }
  return { start, count, weights, stride };
}

function resampleAxis(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  dstSize: number,
  horizontal: boolean,
): Uint8ClampedArray {
  const srcSize = horizontal ? width : height;
  const { start, count, weights, stride } = buildWeights(srcSize, dstSize);
  const outWidth = horizontal ? dstSize : width;
  const outHeight = horizontal ? height : dstSize;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const lines = horizontal ? height : width;
  const step = horizontal ? 4 : width * 4;
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * width * 4 : line * 4;
    for (let d = 0; d < dstSize; d++) {
      let r = 0, g = 0, b = 0, a = 0;
      const s0 = start[d];
      const n = count[d];
      const wBase = d * stride;
      for (let k = 0; k < n; k++) {
        const w = weights[wBase + k];
        const p = base + (s0 + k) * step;
        r += src[p] * w;
        g += src[p + 1] * w;
        b += src[p + 2] * w;
        a += src[p + 3] * w;
      }
      const o = horizontal ? (line * outWidth + d) * 4 : (d * outWidth + line) * 4;
      out[o] = r + 0.5;
      out[o + 1] = g + 0.5;
      out[o + 2] = b + 0.5;
      out[o + 3] = a + 0.5;
    }
  }
  return out;
}

/** Desenha uma camada premultiplicada sobre o quadro opaco. */
function blend(dst: Uint8ClampedArray, dstWidth: number, layer: Raster, at: Rect, opacity: number): void {
  for (let y = 0; y < layer.height; y++) {
    const dy = at.y + y;
    if (dy < 0 || dy >= OUTPUT_HEIGHT) continue;
    for (let x = 0; x < layer.width; x++) {
      const dx = at.x + x;
      if (dx < 0 || dx >= dstWidth) continue;
      const s = (y * layer.width + x) * 4;
      const d = (dy * dstWidth + dx) * 4;
      const a = (layer.data[s + 3] / 255) * opacity;
      if (a <= 0) continue;
      const inv = 1 - a;
      dst[d] = layer.data[s] * opacity + dst[d] * inv;
      dst[d + 1] = layer.data[s + 1] * opacity + dst[d + 1] * inv;
      dst[d + 2] = layer.data[s + 2] * opacity + dst[d + 2] * inv;
    }
  }
}

/**
 * Gera o quadro final 1366 × 768: fundo na cor da marca, arte inteira
 * centralizada e, opcionalmente, a logo no canto escolhido.
 */
export function composeFrame(
  art: Raster,
  post: Pick<PostSettings, 'fill_color' | 'watermark' | 'watermark_corner' | 'watermark_width' | 'watermark_opacity'>,
  logo: Raster | null,
): Raster {
  const frame = new Uint8ClampedArray(OUTPUT_WIDTH * OUTPUT_HEIGHT * 4);
  const [r, g, b] = hexToRgb(FILL_HEX[post.fill_color]);
  for (let i = 0; i < frame.length; i += 4) {
    frame[i] = r;
    frame[i + 1] = g;
    frame[i + 2] = b;
    frame[i + 3] = 255;
  }

  const layout = composition(art, post, logo);
  const scaledArt = resize(art, layout.image.width, layout.image.height);
  blend(frame, OUTPUT_WIDTH, scaledArt, layout.image, 1);

  if (layout.watermark && logo) {
    const scaledLogo = resize(logo, layout.watermark.width, layout.watermark.height);
    blend(frame, OUTPUT_WIDTH, scaledLogo, layout.watermark, post.watermark_opacity);
  }
  return { data: frame, width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT };
}
