import { IMAGE_LIMITS, sniffImage } from '../../shared/validation';

/**
 * Lado maior usado ao reduzir uma arte grande demais: o dobro da largura da
 * TV (1366), o que mantém a nitidez com folga e fica longe dos limites.
 */
export const SHRINK_LONG_SIDE = 2732;

/** true quando a arte passa do limite de peso ou de dimensões, mas pode ser reduzida aqui. */
export function needsShrink(bytes: Uint8Array): boolean {
  const info = sniffImage(bytes);
  if (!info || !info.width || !info.height) return false;
  return (
    bytes.length > IMAGE_LIMITS.maxBytes ||
    Math.max(info.width, info.height) > IMAGE_LIMITS.maxSide ||
    info.width * info.height > IMAGE_LIMITS.maxPixels
  );
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao gerar a imagem reduzida.'))), type, quality),
  );
}

/**
 * Reduz a arte no navegador, sem mudar a proporção. PNG continua PNG
 * (preserva transparência) a menos que passe de 15 MB; aí vira JPG.
 */
export async function shrinkImage(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, SHRINK_LONG_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('O navegador não conseguiu reduzir a imagem.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);

    const base = file.name.replace(/\.[^.]+$/, '');
    if (file.type === 'image/png') {
      const png = await toBlob(canvas, 'image/png');
      if (png.size <= IMAGE_LIMITS.maxBytes) return new File([png], `${base}.png`, { type: 'image/png' });
    }
    const jpg = await toBlob(canvas, 'image/jpeg', 0.92);
    return new File([jpg], `${base}.jpg`, { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}
