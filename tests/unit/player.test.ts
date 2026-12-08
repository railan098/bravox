import { parse } from 'acorn';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../../tv/public/player.js', import.meta.url), 'utf8');

interface Item {
  id: string;
  url: string;
  seconds: number;
  transition: string;
  transition_ms: number;
  ends_at: string | null;
}

function loadPlayer() {
  const sandbox: Record<string, unknown> = {};
  vm.runInNewContext(source, sandbox);
  return (sandbox.BravoxPlayer as { createPlayer(deps: unknown): any }).createPlayer;
}

/** Relógio, rede e imagens simulados. */
function harness(opts: { reducedMotion?: boolean } = {}) {
  let now = Date.UTC(2026, 11, 8, 12, 0, 0);
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const rendered: { id: string; transition: string; ms: number }[] = [];
  let idleCount = 0;
  const broken = new Set<string>();
  const preloadCalls: string[] = [];
  const cached = new Set<string>();
  let network: 'up' | 'down' = 'up';
  let server: { now: string; items: Item[] } = { now: new Date(now).toISOString(), items: [] };
  const requests: string[] = [];

  const deps = {
    now: () => now,
    setTimeout(fn: () => void, ms: number) {
      const id = ++seq;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
    request(url: string, ok: (d: unknown) => void, fail: () => void) {
      requests.push(url);
      if (network === 'down') return fail();
      ok(JSON.parse(JSON.stringify({ ...server, now: new Date(now).toISOString() })));
    },
    preload(url: string, ok: () => void, fail: () => void) {
      preloadCalls.push(url);
      // Sem rede, só carrega o que já está no cache do navegador.
      if (broken.has(url) || (network === 'down' && !cached.has(url))) return fail();
      cached.add(url);
      ok();
    },
    render(item: Item, transition: string, ms: number) {
      rendered.push({ id: item.id, transition, ms });
    },
    idle() {
      idleCount++;
    },
    reducedMotion: !!opts.reducedMotion,
  };

  function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | null = null;
      for (const entry of timers) if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  }

  return {
    deps,
    advance,
    rendered,
    requests,
    preloadCalls,
    broken,
    get idleCount() {
      return idleCount;
    },
    setServer(items: Item[]) {
      server = { now: new Date(now).toISOString(), items };
    },
    setNetwork(state: 'up' | 'down') {
      network = state;
    },
    iso: (offsetMs: number) => new Date(now + offsetMs).toISOString(),
    get now() {
      return now;
    },
  };
}

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id,
  url: `https://cdn.test/${id}.jpg`,
  seconds: 10,
  transition: 'fade',
  transition_ms: 500,
  ends_at: null,
  ...over,
});

describe('player da TV (ES5)', () => {
  let createPlayer: (deps: unknown) => any;
  beforeEach(() => {
    createPlayer = loadPlayer();
  });

  it('usa somente sintaxe ES5', () => {
    expect(() => parse(source, { ecmaVersion: 5, sourceType: 'script' })).not.toThrow();
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\bfetch\(|\bPromise\b|=>|`/);
  });

  it('exibe a primeira arte imediatamente com a programação embutida e respeita o tempo de cada slide', () => {
    const h = harness();
    const items = [item('a', { seconds: 5 }), item('b', { seconds: 7, transition: 'slide-left', transition_ms: 800 })];
    h.setServer(items);
    createPlayer(h.deps).start({ now: h.iso(0), items });
    expect(h.rendered[0].id).toBe('a');
    expect(h.requests.length).toBe(0);
    h.advance(5000);
    expect(h.rendered[1]).toEqual({ id: 'b', transition: 'slide-left', ms: 800 });
    h.advance(7000);
    expect(h.rendered[2].id).toBe('a');
  });

  it('consulta a programação a cada 30 s e adota a nova ordem entre slides', () => {
    const h = harness();
    const items = [item('a', { seconds: 20 }), item('b'), item('c')];
    h.setServer(items);
    createPlayer(h.deps).start({ now: h.iso(0), items });
    h.setServer([item('a', { seconds: 20 }), item('c'), item('b')]);
    h.advance(20000);
    expect(h.rendered.map((r) => r.id)).toEqual(['a', 'b']); // ordem antiga até a consulta
    h.advance(10000); // 30 s: consulta
    expect(h.requests.length).toBe(1);
    h.advance(10000);
    expect(h.rendered.map((r) => r.id)).toEqual(['a', 'b', 'a']);
    h.advance(10000); // t = 50 s: depois de "a" vem "c" na nova ordem
    expect(h.rendered.at(-1)?.id).toBe('c');
  });

  it('remove a oferta assim que vence, mesmo sem rede', () => {
    const h = harness();
    const items = [item('a', { seconds: 60, ends_at: null }), item('b', { seconds: 60, ends_at: null })];
    items[0].ends_at = h.iso(15000);
    h.setServer(items);
    createPlayer(h.deps).start({ now: h.iso(0), items });
    h.setNetwork('down');
    h.advance(16000);
    expect(h.rendered.at(-1)?.id).toBe('b');
    h.advance(120000);
    expect(h.rendered.every((r, i) => i === 0 || r.id === 'b')).toBe(true);
  });

  it('usa o relógio do servidor mesmo com o relógio da TV adiantado', () => {
    const h = harness();
    const items = [item('a', { ends_at: null })];
    // Servidor está 1 h atrás do relógio da TV; validade em 10 min no relógio do servidor.
    const serverNow = new Date(h.now - 3600e3).toISOString();
    items[0].ends_at = new Date(h.now - 3600e3 + 600e3).toISOString();
    createPlayer(h.deps).start({ now: serverNow, items });
    expect(h.rendered[0]?.id).toBe('a');
    expect(h.idleCount).toBe(0);
  });

  it('pula imagens com erro, limita tentativas e mostra a logo se todas falharem', () => {
    const h = harness();
    const items = [item('a', { seconds: 5 }), item('b', { seconds: 5 })];
    h.broken.add(items[0].url);
    h.setServer(items);
    createPlayer(h.deps).start({ now: h.iso(0), items });
    expect(h.rendered[0].id).toBe('b');
    h.broken.add(items[1].url);
    h.advance(60000);
    expect(h.idleCount).toBeGreaterThanOrEqual(1);
    const attemptsA = h.preloadCalls.filter((u) => u === items[0].url).length;
    h.advance(60000);
    expect(h.preloadCalls.filter((u) => u === items[0].url).length - attemptsA).toBeLessThanOrEqual(3);
  });

  it('retoma quando a rede volta', () => {
    const h = harness();
    const items = [item('a', { seconds: 5 })];
    h.setServer(items);
    const p = createPlayer(h.deps);
    h.setNetwork('down');
    p.start(null);
    expect(h.rendered.length).toBe(0);
    h.advance(65000);
    expect(h.rendered.length).toBe(0);
    h.setNetwork('up');
    p.online();
    h.advance(1000);
    expect(h.rendered[0]?.id).toBe('a');
  });

  it('fila vazia mostra a logo e sai dela quando surge uma oferta', () => {
    const h = harness();
    h.setServer([]);
    createPlayer(h.deps).start({ now: h.iso(0), items: [] });
    expect(h.rendered.length).toBe(0);
    h.setServer([item('n')]);
    h.advance(31000);
    expect(h.rendered[0]?.id).toBe('n');
  });

  it('oferta pausada ou removida sai da tela na consulta seguinte', () => {
    const h = harness();
    const items = [item('a', { seconds: 100 }), item('b', { seconds: 100 })];
    h.setServer(items);
    createPlayer(h.deps).start({ now: h.iso(0), items });
    h.setServer([items[1]]);
    h.advance(30000);
    expect(h.rendered.at(-1)?.id).toBe('b');
  });

  it('com movimento reduzido troca deslizar por dissolver', () => {
    const h = harness({ reducedMotion: true });
    const items = [item('a', { seconds: 5 }), item('b', { transition: 'slide-right' })];
    createPlayer(h.deps).start({ now: h.iso(0), items });
    h.advance(5000);
    expect(h.rendered[1].transition).toBe('fade');
  });

  it('pré-carrega a próxima arte durante a exibição', () => {
    const h = harness();
    const items = [item('a'), item('b')];
    createPlayer(h.deps).start({ now: h.iso(0), items });
    expect(h.preloadCalls).toContain(items[1].url);
  });

  it('entende datas ISO com e sem fração e fuso', () => {
    const h = harness();
    const p = createPlayer(h.deps);
    expect(p.parseIso('2026-12-08T15:00:00.000Z')).toBe(Date.UTC(2026, 11, 8, 15));
    expect(p.parseIso('2026-12-08T12:00:00-03:00')).toBe(Date.UTC(2026, 11, 8, 15));
    expect(p.parseIso('2026-12-08T15:00:00.123456+00:00')).toBe(Date.UTC(2026, 11, 8, 15, 0, 0, 123));
  });
});
