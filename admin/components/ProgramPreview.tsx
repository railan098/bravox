'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { AdminPost } from '../../shared/types';
import { TRANSITION_LABEL } from '../../shared/validation';

interface Props {
  posts: AdminPost[];
  /** Diferença entre o relógio do servidor e o do aparelho (ms). */
  clockOffset: number;
}

/**
 * Prévia da programação: simula, neste aparelho, a sequência que a TV
 * recebe agora. Não confirma que a TV física está ligada.
 */
export function ProgramPreview({ posts, clockOffset }: Props) {
  const playlist = useMemo(
    () =>
      posts.filter(
        (p) => p.status === 'live' && p.display_url && (!p.ends_at || Date.parse(p.ends_at) > Date.now() + clockOffset),
      ),
    [posts, clockOffset],
  );
  const [index, setIndex] = useState(0);
  const [tick, setTick] = useState(0);
  const timer = useRef<number | null>(null);
  const ids = playlist.map((p) => p.id).join(',');

  useEffect(() => {
    setIndex((i) => (playlist.length ? i % playlist.length : 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const current = playlist.length ? playlist[index % playlist.length] : null;

  useEffect(() => {
    if (!current) return;
    timer.current = window.setTimeout(() => {
      setIndex((i) => (i + 1) % Math.max(1, playlist.length));
      setTick((t) => t + 1);
    }, current.seconds * 1000);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [current, playlist.length, tick]);

  const total = playlist.reduce((s, p) => s + p.seconds, 0);

  return (
    <section className="program" aria-labelledby="program-title">
      <div className="program-head">
        <h2 id="program-title">Prévia da programação</h2>
        <p className="muted">
          {playlist.length
            ? `${playlist.length} ${playlist.length === 1 ? 'arte' : 'artes'} em exibição, ciclo de ${total} s`
            : 'Nada em exibição agora'}
        </p>
      </div>

      <div className="tv-bezel">
        <div className="tv-screen">
          {current ? (
            <div
              key={`${current.id}-${tick}`}
              className={
                current.transition === 'cut' || tick === 0 ? 'program-slide' : `program-slide enter-${current.transition}`
              }
              style={{ animationDuration: `${current.transition_ms}ms` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={current.display_url ?? ''} alt={`Em exibição: ${current.title}`} />
            </div>
          ) : (
            <div className="program-idle">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/admin/brand/bravox-branca.png" alt="Tela de espera com a logo Bravox" />
            </div>
          )}
        </div>
      </div>

      {playlist.length > 0 && (
        <ol className="tape" aria-label="Sequência da programação">
          {playlist.map((p, i) => {
            const active = current?.id === p.id;
            return (
              <li
                key={p.id}
                className={active ? 'tape-seg active' : 'tape-seg'}
                style={{ flexGrow: p.seconds }}
                title={`${p.title} — ${p.seconds} s, ${TRANSITION_LABEL[p.transition]}`}
              >
                <span className="sr-only">
                  {i + 1}. {p.title}, {p.seconds} segundos{active ? ' (na tela agora)' : ''}
                </span>
                {active && <span key={tick} className="tape-fill" style={{ animationDuration: `${p.seconds}s` }} />}
              </li>
            );
          })}
        </ol>
      )}

      <p className="hint">
        Simulação feita neste aparelho a partir da fila. Ela não confirma que a TV da loja está ligada; a TV atualiza a
        programação em até 30 segundos.
      </p>
    </section>
  );
}
