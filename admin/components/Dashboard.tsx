'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AdminPost, PostsResponse } from '../../shared/types';
import { api, ApiError } from '../lib/api';
import { Editor } from './Editor';
import { ProgramPreview } from './ProgramPreview';
import { Queue, Thumb } from './Queue';
import { RemoveDialog } from './RemoveDialog';

interface Props {
  email: string;
  onLogout(): void;
  onSessionLost(): void;
}

const REFRESH_MS = 30000;

export function Dashboard({ email, onLogout, onSessionLost }: Props) {
  const [data, setData] = useState<PostsResponse | null>(null);
  const [offset, setOffset] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [editing, setEditing] = useState<AdminPost | 'new' | null>(null);
  const [removing, setRemoving] = useState<AdminPost | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const demoTried = useRef(false);

  const handleError = useCallback(
    (err: unknown) => {
      const e = err as ApiError;
      if (e.status === 401) return onSessionLost();
      setNotice({ kind: 'error', text: e.message });
    },
    [onSessionLost],
  );

  const load = useCallback(async () => {
    try {
      const sent = Date.now();
      const res = await api.posts();
      setOffset(Date.parse(res.now) - (sent + Date.now()) / 2);
      setData(res);
      setLoadError(null);
      // Primeira abertura: importa o exemplo uma única vez.
      if (res.demo_status === 'pending' && !demoTried.current) {
        demoTried.current = true;
        try {
          await api.ensureDemo();
          setData(await api.posts());
        } catch (err) {
          handleError(err);
        }
      }
    } catch (err) {
      const e = err as ApiError;
      if (e.status === 401) return onSessionLost();
      setLoadError(e.message);
    }
  }, [handleError, onSessionLost]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  async function act(post: AdminPost, fn: () => Promise<unknown>, message: string) {
    setBusyId(post.id);
    try {
      await fn();
      setNotice({ kind: 'ok', text: message });
    } catch (err) {
      handleError(err);
    } finally {
      setBusyId(null);
      await load();
    }
  }

  async function reorder(ids: string[], announce: string) {
    if (!data) return;
    const byId = new Map(data.posts.map((p) => [p.id, p]));
    setData({ ...data, posts: ids.map((id) => byId.get(id)!).filter(Boolean) });
    try {
      await api.reorder(ids);
      setNotice({ kind: 'ok', text: announce });
    } catch (err) {
      handleError(err);
    } finally {
      await load();
    }
  }

  const demo = data?.demo ?? null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/admin/brand/bravox-colorida.png" alt="Mercearia Bravox" width={44} height={41} />
          <h1>Painel de ofertas</h1>
        </div>
        <div className="account">
          <span className="muted account-email">{email}</span>
          <button type="button" className="btn btn-ghost" onClick={onLogout}>
            Sair
          </button>
        </div>
      </header>

      <div className="notice-area" aria-live="polite">
        {notice && (
          <div className={`notice notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
            <p>{notice.text}</p>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setNotice(null)}>
              Fechar aviso
            </button>
          </div>
        )}
      </div>

      {loadError && !data && (
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>
            Tentar novamente
          </button>
        </div>
      )}

      {!data && !loadError && <p className="loading">Carregando a fila…</p>}

      {data && (
        <main className="layout">
          <div className="col-preview">
            <ProgramPreview posts={data.posts} clockOffset={offset} />
          </div>

          <section className="col-queue" aria-labelledby="queue-title">
            <div className="queue-head">
              <h2 id="queue-title">Fila de publicações</h2>
              <button type="button" className="btn btn-primary btn-new" onClick={() => setEditing('new')}>
                Nova publicação
              </button>
            </div>
            {loadError && (
              <p className="field-error" role="alert">
                {loadError} A fila abaixo pode estar desatualizada.
              </p>
            )}
            <Queue
              posts={data.posts}
              busyId={busyId}
              onReorder={(ids, msg) => void reorder(ids, msg)}
              onEdit={(p) => setEditing(p)}
              onDuplicate={(p) => void act(p, () => api.duplicate(p.id), `Cópia de “${p.title}” criada como rascunho.`)}
              onPause={(p) => void act(p, () => api.pause(p.id, p.revision), `“${p.title}” pausada. Ela sai da TV na próxima atualização.`)}
              onResume={(p) => void act(p, () => api.resume(p.id, p.revision), `“${p.title}” voltou para a programação.`)}
              onRemove={(p) => setRemoving(p)}
            />

            <section className="demo" aria-labelledby="demo-title">
              <h2 id="demo-title">Demonstração</h2>
              {demo ? (
                <div className="demo-card">
                  <Thumb post={demo} />
                  <div>
                    <h3>{demo.title}</h3>
                    <p className="help">
                      Encarte original de exemplo. A validade impressa já terminou, por isso ele fica fora da programação da TV.
                    </p>
                    <div className="row-actions">
                      <button type="button" className="btn btn-small" onClick={() => setEditing(demo)}>
                        Ver prévia
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busyId === demo.id}
                        onClick={() => void act(demo, () => api.duplicate(demo.id), 'Cópia do exemplo criada como rascunho na fila.')}
                      >
                        Duplicar como rascunho
                      </button>
                      <button type="button" className="btn btn-small btn-danger-text" onClick={() => setRemoving(demo)}>
                        Remover
                      </button>
                    </div>
                  </div>
                </div>
              ) : data.demo_status === 'removed' ? (
                <div className="demo-card demo-removed">
                  <p className="help">O exemplo foi removido.</p>
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={async () => {
                      try {
                        await api.restoreDemo();
                        setNotice({ kind: 'ok', text: 'Exemplo restaurado na área Demonstração.' });
                      } catch (err) {
                        handleError(err);
                      }
                      await load();
                    }}
                  >
                    Restaurar exemplo
                  </button>
                </div>
              ) : (
                <p className="help">Preparando o exemplo…</p>
              )}
            </section>
          </section>
        </main>
      )}

      {data && (
        <div className="mobile-bar">
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            Nova publicação
          </button>
        </div>
      )}

      {editing && data && (
        <Editor
          post={editing === 'new' ? null : editing}
          defaults={data.settings}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setNotice({ kind: 'ok', text: msg });
            void load();
          }}
          onConflict={() => {
            setEditing(null);
            void load();
          }}
        />
      )}

      {removing && (
        <RemoveDialog
          post={removing}
          onClose={() => setRemoving(null)}
          onRemoved={(msg) => {
            setNotice({ kind: 'ok', text: msg });
            void load();
          }}
        />
      )}
    </div>
  );
}
