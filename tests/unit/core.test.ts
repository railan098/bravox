import { describe, expect, it } from 'vitest';
import { composition, fillsScreen, fitArt, fitContain, OUTPUT_HEIGHT, OUTPUT_WIDTH, watermarkMargin, watermarkRect } from '../../shared/layout';
import { displayStatus } from '../../shared/schedule';
import { fromZonedInput, toZonedInput } from '../../shared/time';
import { parseSettings, sniffImage, validateImage, ValidationError } from '../../shared/validation';
import { bytes } from '../helpers/codecs';

const base = {
  title: 'Oferta',
  seconds: 10,
  transition: 'fade',
  transition_ms: 800,
  starts_at: null,
  ends_at: null,
  watermark: 'white',
  watermark_corner: 'bottom-right',
  watermark_width: 14,
  watermark_opacity: 0.9,
  fill_color: 'tomato',
};

describe('validação de imagem', () => {
  it('reconhece o encarte real e as logos pelos bytes', () => {
    expect(sniffImage(bytes('assets/encarte-fim-de-semana.jpg'))).toMatchObject({ type: 'jpeg', width: 1070, height: 1531 });
    expect(sniffImage(bytes('assets/bravox-branca.png'))).toMatchObject({ type: 'png', width: 508, height: 131 });
    expect(sniffImage(bytes('assets/bravox-colorida.png'))).toMatchObject({ type: 'png', width: 172, height: 161 });
  });

  it('recusa arquivo com extensão de imagem mas conteúdo diferente', () => {
    expect(() => validateImage(new TextEncoder().encode('GIF89a falso'))).toThrow(ValidationError);
    expect(() => validateImage(new Uint8Array())).toThrow(/vazio/);
  });

  it('recusa imagens pequenas demais e grandes demais', () => {
    const png = (w: number, h: number) => {
      const b = new Uint8Array(33);
      b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
      new DataView(b.buffer).setUint32(16, w);
      new DataView(b.buffer).setUint32(20, h);
      return b;
    };
    expect(() => validateImage(png(200, 200))).toThrow(/pelo menos 320/);
    expect(() => validateImage(png(5000, 4000))).toThrow(/10 megapixels/);
    expect(validateImage(png(1366, 768)).width).toBe(1366);
  });

  it('considera a orientação EXIF de fotos de celular', () => {
    // JPEG mínimo: SOI, APP1 Exif (orientação 6), SOF0 800×600.
    const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const app1 = [0xff, 0xe1, 0, exif.length + 2, ...exif];
    const sof = [0xff, 0xc0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 1, 1, 0x11, 0];
    const info = sniffImage(new Uint8Array([0xff, 0xd8, ...app1, ...sof]));
    expect(info).toMatchObject({ orientation: 6, width: 600, height: 800 });
  });
});

describe('validação dos campos', () => {
  it('aceita valores válidos e normaliza o título', () => {
    expect(parseSettings({ ...base, title: '  Hortifruti   de quarta ' }).title).toBe('Hortifruti de quarta');
  });
  it.each([
    [{ seconds: 2 }, 'seconds'],
    [{ seconds: 121 }, 'seconds'],
    [{ transition: 'zoom' }, 'transition'],
    [{ transition_ms: 5000 }, 'transition_ms'],
    [{ watermark_corner: 'center' }, 'watermark_corner'],
    [{ watermark_opacity: 0.1 }, 'watermark_opacity'],
    [{ starts_at: '2026-12-10T10:00' }, 'starts_at'],
    [{ starts_at: '2026-12-10T10:00:00Z', ends_at: '2026-12-10T09:00:00Z' }, 'ends_at'],
  ])('recusa %o', (over, field) => {
    try {
      parseSettings({ ...base, ...over });
      throw new Error('deveria falhar');
    } catch (e) {
      expect((e as ValidationError).field).toBe(field);
    }
  });
});

describe('composição 16:9', () => {
  it('arte vertical fica inteira, centralizada, com laterais', () => {
    const r = fitContain(1070, 1531);
    expect(r.height).toBe(OUTPUT_HEIGHT);
    expect(r.y).toBe(0);
    expect(r.width).toBeLessThan(OUTPUT_WIDTH);
    expect(r.x).toBeGreaterThan(0);
    expect(r.x * 2 + r.width).toBeLessThanOrEqual(OUTPUT_WIDTH);
  });

  it('arte panorâmica ganha faixas acima e abaixo, sem corte', () => {
    const r = fitContain(3000, 1000);
    expect(r.width).toBe(OUTPUT_WIDTH);
    expect(r.y).toBeGreaterThan(0);
  });

  it('arte quase 16:9 (4231 × 2430) preenche a tela sem laterais, cortando pouco', () => {
    expect(fillsScreen(4231, 2430)).toBe(true);
    const r = fitArt(4231, 2430);
    expect(r.x).toBeLessThanOrEqual(0);
    expect(r.y).toBeLessThanOrEqual(0);
    expect(r.x + r.width).toBeGreaterThanOrEqual(OUTPUT_WIDTH);
    expect(r.y + r.height).toBeGreaterThanOrEqual(OUTPUT_HEIGHT);
    expect(r.height - OUTPUT_HEIGHT).toBeLessThanOrEqual(20);
  });

  it('16:9 exato ocupa o quadro sem corte', () => {
    expect(fitArt(1920, 1080)).toEqual({ x: 0, y: 0, width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT });
  });

  it('vertical e panorâmica continuam inteiras', () => {
    expect(fillsScreen(1070, 1531)).toBe(false);
    expect(fitArt(1070, 1531)).toEqual(fitContain(1070, 1531));
    expect(fitArt(3000, 1000)).toEqual(fitContain(3000, 1000));
  });

  it('marca-d’água respeita a margem nos quatro cantos e a proporção da logo', () => {
    const m = watermarkMargin();
    for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      const r = watermarkRect(corner, 20, 508, 131);
      expect(r.x).toBeGreaterThanOrEqual(m);
      expect(r.y).toBeGreaterThanOrEqual(m);
      expect(r.x + r.width).toBeLessThanOrEqual(OUTPUT_WIDTH - m);
      expect(r.y + r.height).toBeLessThanOrEqual(OUTPUT_HEIGHT - m);
      expect(Math.abs(r.width / r.height - 508 / 131)).toBeLessThan(0.05);
    }
  });

  it('desligar a marca remove a camada', () => {
    expect(composition({ width: 1366, height: 768 }, { ...base, watermark: 'off' } as never, null).watermark).toBeNull();
  });
});

describe('estado e fuso', () => {
  const now = Date.parse('2026-12-08T15:00:00Z');
  it.each([
    [{ state: 'draft', starts_at: null, ends_at: null }, 'draft'],
    [{ state: 'published', starts_at: null, ends_at: null }, 'live'],
    [{ state: 'published', starts_at: '2026-12-09T00:00:00Z', ends_at: null }, 'scheduled'],
    [{ state: 'published', starts_at: null, ends_at: '2026-12-08T14:00:00Z' }, 'ended'],
    [{ state: 'paused', starts_at: null, ends_at: null }, 'paused'],
    [{ state: 'paused', starts_at: null, ends_at: '2026-12-01T00:00:00Z' }, 'ended'],
  ] as const)('%o → %s', (post, expected) => {
    expect(displayStatus(post, now)).toBe(expected);
  });

  it('converte o horário de Brasília para instante com fuso e volta', () => {
    expect(fromZonedInput('2026-12-14T07:00')).toBe('2026-12-14T10:00:00.000Z');
    expect(toZonedInput('2026-12-14T10:00:00.000Z')).toBe('2026-12-14T07:00');
    expect(fromZonedInput('inválido')).toBeNull();
  });
});
