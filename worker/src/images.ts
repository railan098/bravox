import decodeJpeg, { init as initJpegDecode } from '@jsquash/jpeg/decode';
import encodeJpeg, { init as initJpegEncode } from '@jsquash/jpeg/encode';
import decodePng, { init as initPngDecode } from '@jsquash/png/decode';
import jpegDecWasm from '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm';
import jpegEncWasm from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm';
// @ts-ignore -- o .d.ts vizinho descreve os exports do wasm-bindgen; o Wrangler entrega um WebAssembly.Module.
import pngWasm from '@jsquash/png/codec/pkg/squoosh_png_bg.wasm';
import logoWhiteBytes from '../../assets/bravox-branca.png';
import logoColorBytes from '../../assets/bravox-colorida.png';
import { createRenderer, type Renderer } from '../../shared/render';

/**
 * Processamento de imagem compatível com o runtime da Cloudflare: codecs
 * MozJPEG e PNG compilados para WebAssembly (jSquash) e composição em
 * TypeScript puro. Não depende de Sharp nem do Cloudflare Images.
 */
let renderer: Renderer | null = null;

export function getRenderer(): Renderer {
  if (!renderer) {
    initJpegDecode(jpegDecWasm);
    initJpegEncode(jpegEncWasm);
    const pngReady = initPngDecode(pngWasm as WebAssembly.Module);
    renderer = createRenderer({
      decodeJpeg: (buf) => decodeJpeg(buf, { preserveOrientation: true }),
      decodePng: async (buf) => {
        await pngReady;
        return decodePng(buf);
      },
      encodeJpeg: (img, quality) => encodeJpeg({ ...img, colorSpace: 'srgb' } as unknown as Parameters<typeof encodeJpeg>[0], { quality }),
      logos: { white: logoWhiteBytes, color: logoColorBytes },
    });
  }
  return renderer;
}
