import { describe, expect, it } from 'vitest';
import { REFERENCE, UNIVERSE, scoreboard } from '../public/practica-core.js';
import type { Env } from '../src/env';
import worker from '../src/index';
import { creditsUsed, type Deps } from '../src/services/market';
import {
  PRACTICA_GROUP,
  PRACTICA_MAX_TRIES,
  PRACTICA_WARMUP_DAYS,
  deleteConfig,
  practicaSymbols,
  practicaView,
  readConfig,
  refreshPractica,
  saveConfig,
  validateConfig,
  type PracticaConfig,
  type PracticaRow,
} from '../src/services/practica';
import { fakeFetch, memoryKV } from './helpers';

// Viernes 27 nov 2026, 17:00 en NY: la rueda (corta, por Acción de Gracias) ya cerró y quedó firme.
const NOW = new Date('2026-11-27T22:00:00Z');
const CFG: PracticaConfig = { start: '2026-11-27', base: { VTI: 1.2, BND: 0.5 }, cash: 1.5 };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Twelve Data falso: una vela por día hábil desde `start_date` hasta el día anterior a `end_date`. */
function series(opts: { fail?: (symbol: string, n: number) => { status?: number; body: unknown } | null } = {}) {
  let n = 0;
  return fakeFetch((url) => {
    const symbol = url.searchParams.get('symbol')!;
    const failed = opts.fail?.(symbol, n++);
    if (failed) return failed;
    const values = [];
    const end = Date.parse(`${url.searchParams.get('end_date')}T12:00:00Z`);
    for (let t = Date.parse(`${url.searchParams.get('start_date')}T12:00:00Z`); t < end; t += 86_400_000) {
      const dow = new Date(t).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      values.push({ datetime: iso(t), open: '100', high: '102', low: '99', close: '101', volume: '1000' });
    }
    return { body: { values: values.reverse(), status: 'ok' } };
  });
}

const groupsOf = (n: number) => Math.ceil(n / PRACTICA_GROUP);

describe('validateConfig', () => {
  it('sin inicio usa el último cierre; pasa los símbolos a mayúsculas y suma los repetidos', () => {
    expect(validateConfig({ base: { vti: 1, VTI: '0.2', bnd: 0.5 }, cash: '1.5' }, NOW)).toEqual({ start: '2026-11-27', base: { VTI: 1.2, BND: 0.5 }, cash: 1.5 });
    expect(validateConfig({ base: { VTI: 1 } }, NOW).cash).toBe(0);
    // Antes del cierre, el último es el del miércoles (el jueves fue feriado).
    expect(validateConfig({ base: { VTI: 1 } }, new Date('2026-11-27T15:00:00Z')).start).toBe('2026-11-25');
  });

  it('rechaza lo que no se puede simular', () => {
    expect(() => validateConfig({ base: { AAPL: 1 } }, NOW)).toThrow(`tiene que incluir ${REFERENCE}`);
    expect(() => validateConfig({ base: { VTI: 1, 'BTC/USD': 1 } }, NOW)).toThrow('Solo acciones y ETF');
    expect(() => validateConfig({ base: { VTI: 0 } }, NOW)).toThrow('Cantidad no válida');
    expect(() => validateConfig({ base: { VTI: 1 }, cash: -1 }, NOW)).toThrow('Efectivo no válido');
    expect(() => validateConfig({ base: { VTI: 1 }, start: '2026-11-26' }, NOW)).toThrow('abrió la bolsa'); // feriado
    expect(() => validateConfig({ base: { VTI: 1 }, start: '2026-11-30' }, NOW)).toThrow('posterior al último cierre');
    expect(() => validateConfig({ base: { VTI: 1 }, start: '2025-06-02' }, NOW)).toThrow('más de un año');
    expect(() => validateConfig(null, NOW)).toThrow('Envía');
  });
});

describe('refreshPractica', () => {
  it('sin cartera de base no pide nada', async () => {
    const mem = memoryKV();
    const { f, calls } = series();
    expect(await refreshPractica({ kv: mem.kv, now: NOW, fetch: f, twelveKey: 'k' })).toEqual({ refreshed: [], errors: {}, pending: 0 });
    expect(calls).toHaveLength(0);
    expect(mem.writes()).toBe(0);
  });

  it('trae un registro por pasada, con la ventana que necesita la media de 200, y al terminar no pide más', async () => {
    const mem = memoryKV({ practica: CFG });
    const { f, calls } = series();
    const d: Deps = { kv: mem.kv, now: NOW, fetch: f, twelveKey: 'k' };
    const symbols = practicaSymbols(CFG);
    expect(symbols).toEqual([...UNIVERSE, 'VTI', 'BND']);

    const first = await refreshPractica(d);
    expect(first.refreshed).toEqual(symbols.slice(0, PRACTICA_GROUP));
    expect(first.pending).toBe(groupsOf(symbols.length) - 1);
    expect(calls).toHaveLength(PRACTICA_GROUP);
    // Hasta el 27 inclusive (end_date no incluye su día) y desde 330 días antes del inicio.
    expect(calls[0]!.searchParams.get('end_date')).toBe('2026-11-28');
    expect(calls[0]!.searchParams.get('start_date')).toBe(iso(Date.parse('2026-11-27T12:00:00Z') - PRACTICA_WARMUP_DAYS * 86_400_000));
    expect(await creditsUsed(mem.kv, NOW)).toBe(PRACTICA_GROUP);
    // Tres escrituras por pasada: el registro, el índice y el contador de créditos.
    expect(mem.writes()).toBe(3);

    for (let i = 1; i < groupsOf(symbols.length); i++) await refreshPractica(d);
    expect(calls).toHaveLength(symbols.length);
    expect(await creditsUsed(mem.kv, NOW)).toBe(symbols.length);

    const writes = mem.writes();
    expect(await refreshPractica(d)).toEqual({ refreshed: [], errors: {}, pending: 0 });
    expect(calls).toHaveLength(symbols.length);
    expect(mem.writes()).toBe(writes);

    // Con la rueda siguiente cerrada, vuelve a empezar.
    const monday = { ...d, now: new Date('2026-11-30T22:00:00Z') };
    expect((await refreshPractica(monday)).refreshed).toEqual(symbols.slice(0, PRACTICA_GROUP));
    expect(calls.at(-1)!.searchParams.get('end_date')).toBe('2026-12-01');
  });

  it('con el límite por minuto corta la pasada, guarda lo que llegó y después pide solo lo que faltó', async () => {
    const mem = memoryKV({ practica: CFG });
    // El tercer pedido choca con el límite.
    const limited = series({ fail: (_s, n) => (n === 2 ? { status: 429, body: { code: 429, message: 'API credits per minute', status: 'error' } } : null) });
    const d: Deps = { kv: mem.kv, now: NOW, fetch: limited.f, twelveKey: 'k' };
    const first = await refreshPractica(d);
    expect(first.refreshed).toEqual(UNIVERSE.slice(0, 2));
    expect(limited.calls).toHaveLength(3);
    expect(first.pending).toBe(groupsOf(UNIVERSE.length + 2));
    expect(await creditsUsed(mem.kv, NOW)).toBe(2);

    const ok = series();
    const second = await refreshPractica({ ...d, fetch: ok.f });
    expect(second.refreshed).toEqual(UNIVERSE.slice(2, PRACTICA_GROUP));
    expect(second.pending).toBe(groupsOf(UNIVERSE.length + 2) - 1);
  });

  it('un símbolo que Twelve Data no tiene se deja al tercer intento, para no pedirlo cada 10 minutos', async () => {
    const cfg: PracticaConfig = { ...CFG, base: { VTI: 1, NOEXISTE: 1 } };
    const mem = memoryKV({ practica: cfg });
    const total = groupsOf(practicaSymbols(cfg).length);
    const bad = series({ fail: (s) => (s === 'NOEXISTE' ? { body: { code: 404, message: 'symbol not found', status: 'error' } } : null) });
    const d: Deps = { kv: mem.kv, now: NOW, fetch: bad.f, twelveKey: 'k' };
    for (let i = 0; i < total - 1; i++) await refreshPractica(d);
    // Queda el último registro, el de VTI y NOEXISTE.
    for (let i = 1; i < PRACTICA_MAX_TRIES; i++) expect((await refreshPractica(d)).pending).toBe(1);
    const last = await refreshPractica(d);
    expect(last.errors.NOEXISTE).toContain('symbol not found');
    expect(last.pending).toBe(0);
    const calls = bad.calls.length;
    await refreshPractica(d);
    expect(bad.calls).toHaveLength(calls);
  });

  it('con el freno de créditos del día no pide', async () => {
    const mem = memoryKV({ practica: CFG, budget: { day: '2026-11-27', used: 598 } });
    const { f, calls } = series();
    const r = await refreshPractica({ kv: mem.kv, now: NOW, fetch: f, twelveKey: 'k' });
    expect(calls).toHaveLength(0);
    expect(Object.values(r.errors)[0]).toContain('freno de créditos');
  });
});

describe('practicaView', () => {
  it('sin cartera de base responde vacío; con ella, las velas de los registros ya traídos y cuántos faltan', async () => {
    const mem = memoryKV();
    expect(JSON.parse(await practicaView(mem.kv, NOW))).toEqual({ cfg: null });

    await saveConfig(mem.kv, CFG);
    const { f } = series();
    const d: Deps = { kv: mem.kv, now: NOW, fetch: f, twelveKey: 'k' };
    await refreshPractica(d);
    await refreshPractica(d);
    const total = groupsOf(UNIVERSE.length + 2);
    const v = JSON.parse(await practicaView(mem.kv, NOW)) as { cfg: PracticaConfig; target: string; pending: number; total: number; symbols: number; groups: { rows: Record<string, PracticaRow[]> }[] };
    expect(v).toMatchObject({ cfg: CFG, target: '2026-11-27', pending: total - 2, total, symbols: UNIVERSE.length + 2 });
    expect(v.groups).toHaveLength(2);
    expect(Object.keys(v.groups[0]!.rows)).toEqual(UNIVERSE.slice(0, PRACTICA_GROUP));
    expect(v.groups[0]!.rows[UNIVERSE[0]!]!.at(-1)).toEqual(['2026-11-27', 100, 102, 99, 101]);

    await deleteConfig(mem.kv);
    expect(await readConfig(mem.kv)).toBeNull();
    expect(JSON.parse(await practicaView(mem.kv, NOW))).toEqual({ cfg: null });
  });
});

describe('rutas de la práctica simulada', () => {
  const env = (kv: KVNamespace, role?: string) =>
    ({ CACHE: kv, ASSETS: { fetch: async () => new Response('asset') }, TIMEZONE: 'America/Lima', DEV_MODE: 'true', MOCK_DATA: 'true', DEV_ROLE: role }) as unknown as Env;
  const call = (kv: KVNamespace, method: string, path: string, body?: unknown, role?: string) =>
    worker.fetch(
      new Request(`http://localhost${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      env(kv, role),
      {} as ExecutionContext,
    );

  it('un amigo no la ve ni la cambia', async () => {
    const { kv } = memoryKV();
    for (const [method, path] of [['GET', '/api/practica'], ['POST', '/api/practica'], ['DELETE', '/api/practica'], ['POST', '/api/practica/traer']] as const) {
      const res = await call(kv, method, path, method === 'GET' ? undefined : {}, 'friend');
      expect(res.status).toBe(403);
    }
  });

  it('con datos de prueba, lo que entrega el servidor alcanza para armar el marcador', async () => {
    const { kv } = memoryKV();
    const res = await call(kv, 'GET', '/api/practica');
    expect(res.status).toBe(200);
    const v = (await res.json()) as { cfg: PracticaConfig; demo: boolean; groups: { rows: Record<string, PracticaRow[]> }[] };
    expect(v.demo).toBe(true);
    const data = Object.fromEntries(
      v.groups.flatMap((g) => Object.entries(g.rows)).map(([s, rows]) => [s, rows.map(([date, open, high, low, close]) => ({ date, open, high, low, close }))]),
    );
    const sb = scoreboard(data, v.cfg);
    expect(sb.ok).toBe(true);
    expect(sb.accounts!.map((a) => a.method)).toEqual(['tendencia', 'caidas']);
    expect(sb.days).toBe(45);
  });

  it('guardar valida y borrar deja de practicar', async () => {
    const { kv } = memoryKV();
    expect((await call(kv, 'POST', '/api/practica', { base: { AAPL: 1 } })).status).toBe(400);
    const saved = await call(kv, 'POST', '/api/practica', { base: { vti: 2, aapl: 1 }, cash: 3 });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { cfg: PracticaConfig; demo: boolean }).cfg.base).toEqual({ VTI: 2, AAPL: 1 });
    expect((await readConfig(kv))!.cash).toBe(3);
    await call(kv, 'DELETE', '/api/practica');
    expect(await readConfig(kv)).toBeNull();
  });
});
