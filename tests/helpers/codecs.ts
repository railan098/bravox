import { readFileSync } from 'node:fs';
import decodeJpeg, { init as initJpegDecode } from '@jsquash/jpeg/decode.js';
import encodeJpeg, { init as initJpegEncode } from '@jsquash/jpeg/encode.js';
import decodePng, { init as initPngDecode } from '@jsquash/png/decode.js';
import { createRenderer, type Renderer } from '../../shared/render';

// Os tipos do Workers declaram WebAssembly.compile de forma restrita; no Node ele existe.
const wasm = WebAssembly as unknown as { compile(b: Uint8Array): Promise<WebAssembly.Module> };
const nm = (p: string) => new URL(`../../node_modules/${p}`, import.meta.url);
const file = (p: string) => new URL(`../../${p}`, import.meta.url);

export function bytes(path: string): Uint8Array {
  return new Uint8Array(readFileSync(file(path)));
}

/** Mesmo renderizador do Worker, com os WASM carregados do disco. */
export async function nodeRenderer(): Promise<Renderer> {
  await initJpegDecode(await wasm.compile(readFileSync(nm('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm'))));
  await initJpegEncode(await wasm.compile(readFileSync(nm('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm'))));
  await initPngDecode(await wasm.compile(readFileSync(nm('@jsquash/png/codec/pkg/squoosh_png_bg.wasm'))));
  const ab = (p: string) => bytes(p).slice().buffer;
  return createRenderer({
    decodeJpeg: (buf) => decodeJpeg(buf, { preserveOrientation: true }),
    decodePng: (buf) => decodePng(buf),
    encodeJpeg: (img, quality) => encodeJpeg({ ...img, colorSpace: 'srgb' } as unknown as Parameters<typeof encodeJpeg>[0], { quality }),
    logos: { white: ab('assets/bravox-branca.png'), color: ab('assets/bravox-colorida.png') },
  });
}
