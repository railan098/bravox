'use client';

import type { CSSProperties } from 'react';
import { FILL_HEX } from '../../shared/brand';
import { composition, LOGO_SIZE, OUTPUT_HEIGHT, OUTPUT_WIDTH, type Rect } from '../../shared/layout';
import type { PostSettings, Transition } from '../../shared/types';

const pct = (r: Rect): CSSProperties => ({
  left: `${(r.x / OUTPUT_WIDTH) * 100}%`,
  top: `${(r.y / OUTPUT_HEIGHT) * 100}%`,
  width: `${(r.width / OUTPUT_WIDTH) * 100}%`,
  height: `${(r.height / OUTPUT_HEIGHT) * 100}%`,
});

export const LOGO_SRC = {
  white: '/admin/brand/bravox-branca.png',
  color: '/admin/brand/bravox-colorida.png',
} as const;

interface Props {
  /** URL da arte original (ou objeto local) e suas dimensões reais. */
  src: string | null;
  width: number;
  height: number;
  settings: Pick<PostSettings, 'fill_color' | 'watermark' | 'watermark_corner' | 'watermark_width' | 'watermark_opacity'>;
  /** Mudar este número reexecuta a transição de entrada. */
  play?: number;
  transition?: Transition;
  transitionMs?: number;
  label?: string;
}

/**
 * Prévia 16:9 com a MESMA composição usada pelo servidor para gerar o JPG
 * 1366 × 768 (shared/layout.ts): arte inteira centralizada, laterais na cor
 * da marca e marca-d'água no canto escolhido.
 */
export function FramePreview({ src, width, height, settings, play = 0, transition = 'cut', transitionMs = 0, label }: Props) {
  const logo = settings.watermark === 'off' ? null : LOGO_SIZE[settings.watermark];
  const layout = composition({ width, height }, settings, logo);
  const animated = play > 0 && transition !== 'cut' && transitionMs > 0;

  return (
    <div className="frame" style={{ background: FILL_HEX[settings.fill_color] }} role="img" aria-label={label ?? 'Prévia da arte na TV'}>
      <div
        key={play}
        className={animated ? `frame-content enter-${transition}` : 'frame-content'}
        style={animated ? { animationDuration: `${transitionMs}ms` } : undefined}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="frame-art" src={src} alt="" style={pct(layout.image)} draggable={false} />
        ) : (
          <div className="frame-empty">Escolha a imagem da oferta para ver a prévia</div>
        )}
        {src && layout.watermark && settings.watermark !== 'off' && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="frame-logo"
            src={LOGO_SRC[settings.watermark]}
            alt=""
            style={{ ...pct(layout.watermark), opacity: settings.watermark_opacity }}
            draggable={false}
          />
        )}
      </div>
    </div>
  );
}
