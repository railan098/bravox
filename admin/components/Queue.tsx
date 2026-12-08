'use client';

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { STATUS_LABEL } from '../../shared/schedule';
import { validityText } from '../../shared/time';
import type { AdminPost } from '../../shared/types';
import { TRANSITION_LABEL } from '../../shared/validation';

interface Props {
  posts: AdminPost[];
  busyId: string | null;
  onReorder(ids: string[], announce: string): void;
  onEdit(post: AdminPost): void;
  onDuplicate(post: AdminPost): void;
  onPause(post: AdminPost): void;
  onResume(post: AdminPost): void;
  onRemove(post: AdminPost): void;
}

export function Thumb({ post }: { post: AdminPost }) {
  const src = post.display_url ?? post.original_url;
  return (
    <div className="thumb">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" loading="lazy" draggable={false} /> : null}
    </div>
  );
}

export function Queue({ posts, busyId, onReorder, onEdit, onDuplicate, onPause, onResume, onRemove }: Props) {
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const byId = new Map(posts.map((p) => [p.id, p]));
  const order = drag?.order ?? posts.map((p) => p.id);

  function move(id: string, delta: -1 | 1) {
    const ids = posts.map((p) => p.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    onReorder(ids, `“${byId.get(id)?.title}” agora é a ${j + 1}ª da fila.`);
  }

  // Arrastar pela alça: funciona com mouse, caneta e toque (Pointer Events).
  function startDrag(e: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id, order: posts.map((p) => p.id) });
  }

  function moveDrag(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!drag || !listRef.current) return;
    const rows = Array.from(listRef.current.querySelectorAll<HTMLLIElement>('li[data-id]'));
    const without = drag.order.filter((x) => x !== drag.id);
    let target = without.length;
    for (let k = 0; k < rows.length; k++) {
      const row = rows[k];
      if (row.dataset.id === drag.id) continue;
      const rect = row.getBoundingClientRect();
      if (e.clientY < rect.top + rect.height / 2) {
        target = without.indexOf(row.dataset.id as string);
        break;
      }
    }
    const next = [...without.slice(0, target), drag.id, ...without.slice(target)];
    if (next.join() !== drag.order.join()) setDrag({ id: drag.id, order: next });
  }

  function endDrag() {
    if (!drag) return;
    const original = posts.map((p) => p.id);
    const changed = drag.order.join() !== original.join();
    const position = drag.order.indexOf(drag.id) + 1;
    const title = byId.get(drag.id)?.title;
    const ids = drag.order;
    setDrag(null);
    if (changed) onReorder(ids, `“${title}” agora é a ${position}ª da fila.`);
  }

  if (!posts.length) {
    return (
      <div className="queue-empty">
        <p>A fila está vazia. Toque em “Nova publicação” para enviar a primeira oferta; a TV mostra a logo Bravox enquanto isso.</p>
      </div>
    );
  }

  return (
    <ol className="queue" ref={listRef} aria-label="Fila de publicações">
      {order.map((id, index) => {
        const post = byId.get(id);
        if (!post) return null;
        const busy = busyId === post.id;
        const dragging = drag?.id === post.id;
        return (
          <li key={post.id} data-id={post.id} className={dragging ? 'row dragging' : 'row'} aria-busy={busy || undefined}>
            <button
              type="button"
              className="handle"
              aria-label={`Arrastar “${post.title}” para reordenar`}
              onPointerDown={(e) => startDrag(e, post.id)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={() => setDrag(null)}
              title="Arraste para mudar a ordem"
            >
              <span aria-hidden="true">⋮⋮</span>
            </button>
            <Thumb post={post} />
            <div className="row-main">
              <div className="row-title">
                <span className="row-pos" aria-hidden="true">
                  {index + 1}
                </span>
                <h3>{post.title}</h3>
              </div>
              <p className="row-meta">
                <span className={`badge badge-${post.status}`}>{STATUS_LABEL[post.status]}</span>
                <span>
                  {post.seconds} s, {TRANSITION_LABEL[post.transition].toLowerCase()}
                </span>
              </p>
              <p className="row-validity">{validityText(post.starts_at, post.ends_at)}</p>
              <div className="row-actions">
                <button type="button" className="btn btn-small" onClick={() => onEdit(post)} disabled={busy}>
                  Editar
                </button>
                {post.state === 'published' && (
                  <button type="button" className="btn btn-small" onClick={() => onPause(post)} disabled={busy}>
                    Pausar
                  </button>
                )}
                {post.state === 'paused' && (
                  <button type="button" className="btn btn-small" onClick={() => onResume(post)} disabled={busy}>
                    Retomar
                  </button>
                )}
                <button type="button" className="btn btn-small" onClick={() => onDuplicate(post)} disabled={busy}>
                  Duplicar
                </button>
                <button type="button" className="btn btn-small btn-danger-text" onClick={() => onRemove(post)} disabled={busy}>
                  Remover
                </button>
              </div>
            </div>
            <div className="row-order">
              <button
                type="button"
                className="btn btn-small"
                onClick={() => move(post.id, -1)}
                disabled={index === 0 || busy}
                aria-label={`Subir “${post.title}”`}
              >
                Subir
              </button>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => move(post.id, 1)}
                disabled={index === posts.length - 1 || busy}
                aria-label={`Descer “${post.title}”`}
              >
                Descer
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
