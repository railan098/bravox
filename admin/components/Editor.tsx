'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { FILL_HEX, FILL_LABEL } from '../../shared/brand';
import { STATUS_LABEL } from '../../shared/schedule';
import { fromZonedInput, toZonedInput } from '../../shared/time';
import {
  CORNERS,
  FILL_COLORS,
  TRANSITIONS,
  WATERMARKS,
  type AdminPost,
  type AdminSettings,
  type PostSettings,
} from '../../shared/types';
import {
  CORNER_LABEL,
  parseSettings,
  TRANSITION_LABEL,
  sniffImage,
  validateImage,
  ValidationError,
  WATERMARK_LABEL,
} from '../../shared/validation';
import { fillsScreen, fitArt, OUTPUT_HEIGHT, OUTPUT_WIDTH } from '../../shared/layout';
import { api, ApiError, type SaveAction } from '../lib/api';
import { needsShrink, shrinkImage } from '../lib/shrink';
import { FramePreview } from './FramePreview';

interface Props {
  post: AdminPost | null;
  defaults: AdminSettings;
  onClose(): void;
  onSaved(message: string): void;
  onConflict(): void;
}

interface FormState {
  title: string;
  seconds: string;
  transition: PostSettings['transition'];
  transition_ms: number;
  starts_at: string;
  ends_at: string;
  watermark: PostSettings['watermark'];
  watermark_corner: PostSettings['watermark_corner'];
  watermark_width: number;
  watermark_opacity: number;
  fill_color: PostSettings['fill_color'];
}

function initialForm(post: AdminPost | null, d: AdminSettings): FormState {
  if (post) {
    return {
      title: post.title,
      seconds: String(post.seconds),
      transition: post.transition,
      transition_ms: post.transition_ms,
      starts_at: toZonedInput(post.starts_at),
      ends_at: toZonedInput(post.ends_at),
      watermark: post.watermark,
      watermark_corner: post.watermark_corner,
      watermark_width: Number(post.watermark_width),
      watermark_opacity: Number(post.watermark_opacity),
      fill_color: post.fill_color,
    };
  }
  return {
    title: '',
    seconds: String(d.default_seconds),
    transition: d.default_transition,
    transition_ms: d.default_transition_ms,
    starts_at: '',
    ends_at: '',
    watermark: d.default_watermark,
    watermark_corner: d.default_corner,
    watermark_width: 14,
    watermark_opacity: 0.9,
    fill_color: d.default_fill,
  };
}

interface Picked {
  file: File;
  url: string;
  width: number;
  height: number;
  /** Dimensões do arquivo escolhido, quando o painel precisou reduzi-lo. */
  shrunkFrom?: { width: number; height: number };
}

/** Explica, em pixels da TV, como a arte vai ocupar a tela. */
function framingNote(width: number, height: number): string {
  if (fillsScreen(width, height)) {
    const r = fitArt(width, height);
    const cutX = r.width - OUTPUT_WIDTH;
    const cutY = r.height - OUTPUT_HEIGHT;
    if (cutX <= 1 && cutY <= 1) return 'Proporção 16:9: ocupa a tela inteira, sem laterais.';
    const side = cutY > cutX ? `${Math.ceil(cutY / 2)} px em cima e embaixo` : `${Math.ceil(cutX / 2)} px em cada lado`;
    return `Quase 16:9: ocupa a tela inteira, cortando ${side}. Mantenha textos longe das bordas.`;
  }
  return width / height < OUTPUT_WIDTH / OUTPUT_HEIGHT
    ? 'Mais alta que a TV: aparece inteira, com laterais na cor escolhida abaixo.'
    : 'Mais larga que a TV: aparece inteira, com faixas acima e abaixo na cor escolhida.';
}

export function Editor({ post, defaults, onClose, onSaved, onConflict }: Props) {
  const [form, setForm] = useState<FormState>(() => initialForm(post, defaults));
  const [picked, setPicked] = useState<Picked | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; field?: string; conflict?: boolean } | null>(null);
  const [busy, setBusy] = useState<SaveAction | null>(null);
  const [play, setPlay] = useState(0);
  const [shrinking, setShrinking] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const uid = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => () => {
    if (picked) URL.revokeObjectURL(picked.url);
  }, [picked]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function pickFile(input: File | undefined) {
    setFileError(null);
    if (!input) return;
    let file = input;
    try {
      let bytes = new Uint8Array(await file.arrayBuffer());
      let shrunkFrom: Picked['shrunkFrom'];
      // Arte grande demais (ex.: 4231 × 2430 do Photoshop) é reduzida aqui
      // mesmo, em vez de ser recusada: a TV só exibe 1366 × 768.
      if (needsShrink(bytes)) {
        setShrinking(true);
        const before = sniffImage(bytes)!;
        file = await shrinkImage(file);
        bytes = new Uint8Array(await file.arrayBuffer());
        shrunkFrom = { width: before.width, height: before.height };
      }
      // Mesma validação do servidor: formato real, peso e dimensões.
      const info = validateImage(bytes);
      if (picked) URL.revokeObjectURL(picked.url);
      setPicked({ file, url: URL.createObjectURL(file), width: info.width, height: info.height, shrunkFrom });
      if (!form.title.trim()) set('title', file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120));
    } catch (err) {
      setFileError(err instanceof ValidationError ? err.message : 'Não foi possível ler este arquivo.');
    } finally {
      setShrinking(false);
    }
  }

  function settings(): PostSettings {
    return parseSettings({
      ...form,
      starts_at: form.starts_at ? fromZonedInput(form.starts_at) : null,
      ends_at: form.ends_at ? fromZonedInput(form.ends_at) : null,
    });
  }

  async function save(action: SaveAction) {
    setError(null);
    let data: PostSettings;
    try {
      data = settings();
      if (!post && !picked) throw new ValidationError('Escolha a imagem da oferta (JPG ou PNG).', 'image');
    } catch (err) {
      const e = err as ValidationError;
      setError({ message: e.message, field: e.field });
      return;
    }
    setBusy(action);
    try {
      if (post) {
        await api.update(post.id, post.revision, data, action, picked?.file ?? null);
      } else {
        await api.create(data, action === 'publish' ? 'publish' : 'draft', picked!.file);
      }
      const message =
        action === 'publish'
          ? `“${data.title}” publicada na TV.`
          : action === 'draft'
            ? `“${data.title}” salva como rascunho.`
            : `Alterações em “${data.title}” salvas.`;
      dialogRef.current?.close();
      onSaved(message);
    } catch (err) {
      // Os dados preenchidos ficam no formulário para tentar de novo.
      const e = err as ApiError;
      setError({ message: e.message, field: e.field, conflict: e.status === 409 });
    } finally {
      setBusy(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    void save((submitter?.value as SaveAction) || 'draft');
  }

  const src = picked?.url ?? post?.original_url ?? null;
  const width = picked?.width ?? post?.original_width ?? 1366;
  const height = picked?.height ?? post?.original_height ?? 768;
  const isDemo = !!post?.is_demo;
  const onAir = post && post.state !== 'draft';
  const fieldId = (name: string) => `${uid}-${name}`;
  const invalid = (name: string) => (error?.field === name ? true : undefined);
  const visual = {
    fill_color: form.fill_color,
    watermark: form.watermark,
    watermark_corner: form.watermark_corner,
    watermark_width: form.watermark_width,
    watermark_opacity: form.watermark_opacity,
  };

  return (
    <dialog ref={dialogRef} className="editor" aria-labelledby={fieldId('heading')} onClose={onClose} onCancel={() => onClose()}>
      <form onSubmit={submit} noValidate>
        <header className="editor-head">
          <h2 id={fieldId('heading')}>{post ? `Editar “${post.title}”` : 'Nova publicação'}</h2>
          {post && <span className={`badge badge-${post.status}`}>{STATUS_LABEL[post.status]}</span>}
          <button type="button" className="btn btn-ghost" onClick={() => dialogRef.current?.close()}>
            Fechar
          </button>
        </header>

        {error && (
          <div className="alert" role="alert" tabIndex={-1} ref={errorRef}>
            <p>{error.message}</p>
            {error.conflict && (
              <button type="button" className="btn btn-secondary" onClick={onConflict}>
                Atualizar a fila
              </button>
            )}
          </div>
        )}

        <div className="editor-body">
          <div className="editor-preview">
            <FramePreview
              src={src}
              width={width}
              height={height}
              settings={visual}
              play={play}
              transition={form.transition}
              transitionMs={form.transition_ms}
            />
            <p className="hint">Prévia exata do que vai para a TV (1366 × 768 px, 16:9).</p>
          </div>

          <div className="editor-fields">
            <div className={invalid('image') ? 'field invalid' : 'field'}>
              <label htmlFor={fieldId('image')}>{post ? 'Trocar imagem (opcional)' : 'Imagem da oferta'}</label>
              <input
                id={fieldId('image')}
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => void pickFile(e.target.files?.[0])}
                aria-describedby={fieldId('image-help')}
              />
              <p id={fieldId('image-help')} className="help">
                {shrinking
                  ? 'Reduzindo a imagem para o tamanho da TV…'
                  : picked
                    ? picked.shrunkFrom
                      ? `${picked.file.name}: reduzida de ${picked.shrunkFrom.width} × ${picked.shrunkFrom.height} para ${picked.width} × ${picked.height} px.`
                      : `${picked.file.name}: ${picked.width} × ${picked.height} px.`
                    : 'JPG ou PNG. Tamanho ideal: 1366 × 768 px ou 1920 × 1080 px (16:9). Arquivos maiores são reduzidos aqui.'}
              </p>
              {src && !shrinking && (
                <p className="help framing" aria-live="polite">
                  {framingNote(width, height)}
                </p>
              )}
              {fileError && <p className="field-error">{fileError}</p>}
            </div>

            <div className={invalid('title') ? 'field invalid' : 'field'}>
              <label htmlFor={fieldId('title')}>Título interno</label>
              <input
                id={fieldId('title')}
                value={form.title}
                maxLength={120}
                onChange={(e) => set('title', e.target.value)}
                placeholder="Ex.: Hortifruti de quarta"
                autoComplete="off"
              />
            </div>

            <div className={invalid('seconds') ? 'field invalid' : 'field'}>
              <label htmlFor={fieldId('seconds')}>Tempo na tela</label>
              <div className="inline">
                <input
                  id={fieldId('seconds')}
                  type="number"
                  inputMode="numeric"
                  min={3}
                  max={120}
                  value={form.seconds}
                  onChange={(e) => set('seconds', e.target.value)}
                  className="input-short"
                />
                <span>segundos (3 a 120)</span>
              </div>
            </div>

            <fieldset className={invalid('transition') ? 'field invalid' : 'field'}>
              <legend>Transição de entrada</legend>
              <div className="choice-grid">
                {TRANSITIONS.map((t) => (
                  <label key={t} className="choice">
                    <input type="radio" name="transition" checked={form.transition === t} onChange={() => set('transition', t)} />
                    <span>{TRANSITION_LABEL[t]}</span>
                  </label>
                ))}
              </div>
              <div className="inline">
                <label htmlFor={fieldId('tms')} className="sub-label">
                  Duração: {(form.transition_ms / 1000).toLocaleString('pt-BR')} s
                </label>
                <input
                  id={fieldId('tms')}
                  type="range"
                  min={0}
                  max={2000}
                  step={100}
                  value={form.transition_ms}
                  disabled={form.transition === 'cut'}
                  onChange={(e) => set('transition_ms', Number(e.target.value))}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setPlay((p) => p + 1)}
                  disabled={!src || form.transition === 'cut'}
                >
                  Testar transição
                </button>
              </div>
            </fieldset>

            <fieldset className="field">
              <legend>Validade (horário de Brasília)</legend>
              <div className="two">
                <div className={invalid('starts_at') ? 'invalid' : undefined}>
                  <label htmlFor={fieldId('start')} className="sub-label">
                    Início
                  </label>
                  <input
                    id={fieldId('start')}
                    type="datetime-local"
                    value={form.starts_at}
                    onChange={(e) => set('starts_at', e.target.value)}
                  />
                </div>
                <div className={invalid('ends_at') ? 'invalid' : undefined}>
                  <label htmlFor={fieldId('end')} className="sub-label">
                    Término
                  </label>
                  <input id={fieldId('end')} type="datetime-local" value={form.ends_at} onChange={(e) => set('ends_at', e.target.value)} />
                </div>
              </div>
              <p className="help">Deixe em branco para começar agora e não ter prazo. Ao vencer, a arte sai da TV sozinha.</p>
            </fieldset>

            <fieldset className="field">
              <legend>Cor das laterais</legend>
              <div className="swatches">
                {FILL_COLORS.map((c) => (
                  <label key={c} className="swatch">
                    <input type="radio" name="fill" checked={form.fill_color === c} onChange={() => set('fill_color', c)} />
                    <span className="swatch-chip" style={{ background: FILL_HEX[c] }} aria-hidden="true" />
                    <span>{FILL_LABEL[c]}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="field">
              <legend>Marca-d’água</legend>
              <div className="choice-grid three">
                {WATERMARKS.map((w) => (
                  <label key={w} className="choice">
                    <input type="radio" name="watermark" checked={form.watermark === w} onChange={() => set('watermark', w)} />
                    <span>{WATERMARK_LABEL[w]}</span>
                  </label>
                ))}
              </div>
              {form.watermark !== 'off' && (
                <>
                  <p className="sub-label">Canto</p>
                  <div className="corners" role="radiogroup" aria-label="Canto da marca-d’água">
                    {CORNERS.map((c) => (
                      <label key={c} className={`corner corner-${c}`}>
                        <input
                          type="radio"
                          name="corner"
                          checked={form.watermark_corner === c}
                          onChange={() => set('watermark_corner', c)}
                        />
                        <span>{CORNER_LABEL[c]}</span>
                      </label>
                    ))}
                  </div>
                  <label htmlFor={fieldId('wmw')} className="sub-label">
                    Largura: {form.watermark_width}% da tela
                  </label>
                  <input
                    id={fieldId('wmw')}
                    type="range"
                    min={6}
                    max={30}
                    step={1}
                    value={form.watermark_width}
                    onChange={(e) => set('watermark_width', Number(e.target.value))}
                  />
                  <label htmlFor={fieldId('wmo')} className="sub-label">
                    Opacidade: {Math.round(form.watermark_opacity * 100)}%
                  </label>
                  <input
                    id={fieldId('wmo')}
                    type="range"
                    min={20}
                    max={100}
                    step={5}
                    value={Math.round(form.watermark_opacity * 100)}
                    onChange={(e) => set('watermark_opacity', Number(e.target.value) / 100)}
                  />
                </>
              )}
            </fieldset>
          </div>
        </div>

        <footer className="editor-actions">
          {isDemo && <p className="help">O exemplo fica fora da programação. Para usá-lo na TV, duplique-o.</p>}
          {onAir ? (
            <>
              <button type="submit" value="draft" className="btn btn-secondary" disabled={!!busy || shrinking}>
                {busy === 'draft' ? 'Salvando…' : 'Tirar da TV e salvar rascunho'}
              </button>
              <button type="submit" value="keep" className="btn btn-primary" disabled={!!busy || shrinking}>
                {busy === 'keep' ? 'Salvando…' : post?.state === 'paused' ? 'Salvar (continua pausada)' : 'Salvar e manter na TV'}
              </button>
            </>
          ) : (
            <>
              <button type="submit" value="draft" className="btn btn-secondary" disabled={!!busy || shrinking}>
                {busy === 'draft' ? 'Salvando…' : 'Salvar rascunho'}
              </button>
              {!isDemo && (
                <button type="submit" value="publish" className="btn btn-primary" disabled={!!busy || shrinking}>
                  {busy === 'publish' ? 'Publicando…' : 'Publicar na TV'}
                </button>
              )}
            </>
          )}
        </footer>
      </form>
    </dialog>
  );
}
