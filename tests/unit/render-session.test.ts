import { beforeAll, describe, expect, it } from 'vitest';
import { FILL_HEX, hexToRgb } from '../../shared/brand';
import { fitContain, OUTPUT_HEIGHT, OUTPUT_WIDTH } from '../../shared/layout';
import type { Renderer } from '../../shared/render';
import { composeFrame } from '../../shared/raster';
import { assertCsrf, openSession, sealSession, type SessionData } from '../../worker/src/session';
import decodeJpeg from '@jsquash/jpeg/decode.js';
import { bytes, nodeRenderer } from '../helpers/codecs';

const visual = {
  fill_color: 'tomato',
  watermark: 'color',
  watermark_corner: 'bottom-right',
  watermark_width: 14,
  watermark_opacity: 1,
} as const;

describe('JPG final 1366 × 768', () => {
  let renderer: Renderer;
  beforeAll(async () => {
    renderer = await nodeRenderer();
  });

  it('gera JPEG nas dimensões da Philco a partir do encarte real', async () => {
    const out = await renderer.render(bytes('assets/encarte-fim-de-semana.jpg'), visual);
    const img = (await decodeJpeg(out.slice().buffer as ArrayBuffer)) as unknown as { data: Uint8ClampedArray; width: number; height: number };
    expect([img.width, img.height]).toEqual([OUTPUT_WIDTH, OUTPUT_HEIGHT]);
    // Laterais na cor da marca.
    const [r, g, b] = hexToRgb(FILL_HEX.tomato);
    const px = (x: number, y: number) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));
    const corner = px(5, 5);
    [r, g, b].forEach((c, i) => expect(Math.abs(corner[i] - c)).toBeLessThan(8));
  });

  it('não corta a arte: borda superior e inferior do encarte aparecem', () => {
    // Arte sintética 500×1000 com faixas de controle no topo e na base.
    const w = 500, h = 1000;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const band = y < 40 ? [0, 0, 255] : y >= h - 40 ? [0, 200, 0] : [240, 240, 240];
        data.set([...band, 255], i);
      }
    }
    const frame = composeFrame({ data, width: w, height: h }, { ...visual, watermark: 'off' }, null);
    const rect = fitContain(w, h);
    const at = (x: number, y: number) => Array.from(frame.data.slice((y * OUTPUT_WIDTH + x) * 4, (y * OUTPUT_WIDTH + x) * 4 + 3));
    const cx = rect.x + Math.floor(rect.width / 2);
    expect(at(cx, 2)).toEqual([0, 0, 255]);
    expect(at(cx, OUTPUT_HEIGHT - 3)).toEqual([0, 200, 0]);
  });

  it('rejeita conteúdo inválido antes de decodificar', async () => {
    await expect(renderer.render(new TextEncoder().encode('não é imagem'), visual)).rejects.toThrow(/JPG ou PNG/);
  });
});

describe('sessão e CSRF', () => {
  const secret = 'x'.repeat(48);
  const data: SessionData = {
    v: 1, at: 'a.b.c', rt: 'r', exp: 0, uid: 'u', email: 'e@x', csrf: 'token-csrf', iat: Math.floor(Date.now() / 1000),
  };

  it('cifra, abre e detecta adulteração', async () => {
    const sealed = await sealSession(data, secret);
    expect(sealed).not.toContain('a.b.c');
    expect(await openSession(sealed, secret)).toMatchObject({ uid: 'u' });
    const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
    expect(await openSession(tampered, secret)).toBeNull();
    expect(await openSession(sealed, 'y'.repeat(48))).toBeNull();
  });

  it('expira após 7 dias', async () => {
    const sealed = await sealSession({ ...data, iat: 1000 }, secret);
    expect(await openSession(sealed, secret, 1000 + 7 * 86400 + 1)).toBeNull();
  });

  it('exige token e mesma origem nas escritas', () => {
    const req = (headers: Record<string, string>) => new Request('https://painel.test/api/posts', { method: 'POST', headers });
    expect(() => assertCsrf(req({ Origin: 'https://painel.test', 'X-CSRF-Token': 'token-csrf' }), data)).not.toThrow();
    expect(() => assertCsrf(req({ Origin: 'https://painel.test' }), data)).toThrow(/Recarregue/);
    expect(() => assertCsrf(req({ Origin: 'https://outro.test', 'X-CSRF-Token': 'token-csrf' }), data)).toThrow(/origem/);
    expect(() => assertCsrf(req({ 'Sec-Fetch-Site': 'cross-site', 'X-CSRF-Token': 'token-csrf' }), data)).toThrow(/origem/);
  });
});
