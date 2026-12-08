import { composeFrame, type Raster } from './raster';
import type { PostSettings } from './types';
import { validateImage } from './validation';

export interface Codecs {
  decodeJpeg(buf: ArrayBuffer): Promise<Raster>;
  decodePng(buf: ArrayBuffer): Promise<Raster>;
  encodeJpeg(img: Raster, quality: number): Promise<ArrayBuffer>;
  logos: { white: ArrayBuffer; color: ArrayBuffer };
}

export type RenderSettings = Pick<
  PostSettings,
  'fill_color' | 'watermark' | 'watermark_corner' | 'watermark_width' | 'watermark_opacity'
>;

export interface Renderer {
  /** Gera o JPG 1366 × 768 a partir do original já validado. */
  render(original: Uint8Array, settings: RenderSettings): Promise<Uint8Array>;
}

const JPEG_QUALITY = 86;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function createRenderer(codecs: Codecs): Renderer {
  const logoCache = new Map<'white' | 'color', Promise<Raster>>();
  const logo = (kind: 'white' | 'color') => {
    let p = logoCache.get(kind);
    if (!p) {
      p = codecs.decodePng(codecs.logos[kind].slice(0));
      logoCache.set(kind, p);
    }
    return p;
  };

  return {
    async render(original, settings) {
      const info = validateImage(original);
      const buf = toArrayBuffer(original);
      const art = info.type === 'png' ? await codecs.decodePng(buf) : await codecs.decodeJpeg(buf);
      const mark = settings.watermark === 'off' ? null : await logo(settings.watermark);
      const frame = composeFrame(art, settings, mark);
      return new Uint8Array(await codecs.encodeJpeg(frame, JPEG_QUALITY));
    },
  };
}
