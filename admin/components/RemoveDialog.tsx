'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { AdminPost } from '../../shared/types';
import { api, ApiError } from '../lib/api';

interface Props {
  post: AdminPost;
  onClose(): void;
  onRemoved(message: string): void;
}

/** Remoção confirmada digitando o título exato da publicação. */
export function RemoveDialog({ post, onClose, onRemoved }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const matches = typed.trim() === post.title.trim();

  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    setError(null);
    try {
      await api.remove(post.id, post.revision, typed);
      ref.current?.close();
      onRemoved(`“${post.title}” removida.`);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={ref} className="confirm" aria-labelledby={`${id}-h`} onClose={onClose}>
      <form onSubmit={submit}>
        <h2 id={`${id}-h`}>Remover publicação</h2>
        <p>
          {post.status === 'live' ? 'Ela sai da TV imediatamente. ' : ''}A arte e o histórico desta publicação serão apagados. Para
          confirmar, digite o título:
        </p>
        <p className="confirm-title">{post.title}</p>
        <label htmlFor={`${id}-t`} className="sub-label">
          Título da publicação
        </label>
        <input id={`${id}-t`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="btn btn-secondary" onClick={() => ref.current?.close()}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-danger" disabled={!matches || busy}>
            {busy ? 'Removendo…' : 'Remover'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
