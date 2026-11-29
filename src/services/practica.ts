// Práctica simulada (29 nov 2026): dos cuentas de papel con regla fija, comparadas con dejar la cartera quieta. Las
// cuentas las hace el navegador (public/practica-core.js); aquí solo se guarda la cartera de base del dueño y se traen
// los cierres diarios del universo de las reglas.
//
// Son ~50 símbolos, así que no se usan los historiales de 5 años (`hist5:`): leer 50 registros pasaría de los 50
// pedidos y de los 10 ms de procesador del plan gratis. Las velas van en registros propios, de a pocos símbolos y
// solo con los días que hacen falta, y `/api/practica` los entrega como texto, sin interpretarlos.
//
// Los trae la tarea programada después del cierre de Nueva York, 1 crédito por símbolo al día y pocos por pasada (8
// créditos por minuto, compartidos). Sin cartera de base guardada no se pide nada.

import { REFERENCE, UNIVERSE } from '../../public/practica-core.js';
import { ApiError } from '../lib/http';
import { isTradingDay, lastClosedSession } from '../lib/market-hours';
import { addDays } from '../lib/num';
import { getDailySeries } from '../lib/twelvedata';
import { EOD_SETTLE_MIN } from './eod';
import { DAILY_CREDIT_CAP, SYMBOL_RE, creditsUsed, needKey, spendCredits, type Deps } from './market';

/** Símbolos por registro de KV y por pasada de la tarea. */
export const PRACTICA_GROUP = 4;
/** Días de calendario antes del inicio que se guardan: unas 225 ruedas, porque la media de 200 necesita 200. */
export const PRACTICA_WARMUP_DAYS = 330;
/** La práctica no puede empezar más atrás que esto (cada día de más es historial que guardar). */
export const PRACTICA_MAX_BACK_DAYS = 370;
export const PRACTICA_MAX_BASE = 25;
/** Pasadas fallidas de un registro antes de dejarlo hasta la rueda siguiente. */
export const PRACTICA_MAX_TRIES = 3;
/** Los registros de velas se borran solos si la práctica se deja de usar. */
const BARS_TTL_S = 45 * 86_400;

export interface PracticaConfig {
  /** Rueda de inicio (fecha de NY): las cuentas parten de lo que valía la cartera de base a ese cierre. */
  start: string;
  /** La cartera de base: símbolo → cantidad. Tiene que incluir el fondo de referencia. */
  base: Record<string, number>;
  cash: number;
}

export type PracticaRow = [date: string, open: number, high: number, low: number, close: number];

interface Group {
  rows: Record<string, PracticaRow[]>;
}

/** Qué tiene cada registro, para que la tarea no los lea todos en cada pasada. */
interface Index {
  /** Los símbolos, en orden: si cambia la cartera de base, cambia y todo se vuelve a pedir. */
  key: string;
  from: string;
  /** Por registro, la rueda hasta la que ya se trajo. */
  checked: string[];
  /** Por registro, pasadas seguidas que fallaron para la rueda de ahora. */
  tries?: Record<number, number>;
}

const groupKey = (i: number) => `pr:${i}`;

export function practicaSymbols(cfg: PracticaConfig): string[] {
  return [...new Set([...UNIVERSE, REFERENCE, ...Object.keys(cfg.base)])];
}

function chunks(symbols: string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < symbols.length; i += PRACTICA_GROUP) out.push(symbols.slice(i, i + PRACTICA_GROUP));
  return out;
}

export async function readConfig(kv: KVNamespace): Promise<PracticaConfig | null> {
  return (await kv.get<PracticaConfig>('practica', 'json')) ?? null;
}

export function validateConfig(input: unknown, now: Date): PracticaConfig {
  const bad = (m: string) => new ApiError('bad_request', 400, m);
  const raw = (input ?? {}) as { start?: unknown; base?: unknown; cash?: unknown };
  const last = lastClosedSession(now, EOD_SETTLE_MIN);
  const start = raw.start === undefined || raw.start === '' ? last : String(raw.start);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !isTradingDay(start)) throw bad('El inicio tiene que ser un día en que abrió la bolsa de Nueva York.');
  if (start > last) throw bad(`El inicio no puede ser posterior al último cierre (${last}).`);
  if (start < addDays(last, -PRACTICA_MAX_BACK_DAYS)) throw bad('El inicio no puede ser de hace más de un año.');
  if (!raw.base || typeof raw.base !== 'object' || Array.isArray(raw.base)) throw bad('Envía {"base": {"VTI": 1.2, ...}, "cash": 0}.');
  const base: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.base as Record<string, unknown>)) {
    const s = k.trim().toUpperCase();
    const n = Number(v);
    if (!SYMBOL_RE.test(s) || s.includes('/')) throw bad(`Símbolo no válido: «${k.slice(0, 20)}». Solo acciones y ETF.`);
    if (!Number.isFinite(n) || n <= 0 || n > 1e7) throw bad(`Cantidad no válida para ${s}.`);
    base[s] = (base[s] ?? 0) + n;
  }
  if (!base[REFERENCE]) throw bad(`La cartera de base tiene que incluir ${REFERENCE}: de ahí sale el dinero de cada compra simulada.`);
  if (Object.keys(base).length > PRACTICA_MAX_BASE) throw bad(`Hasta ${PRACTICA_MAX_BASE} símbolos en la cartera de base.`);
  const cash = raw.cash === undefined || raw.cash === '' ? 0 : Number(raw.cash);
  if (!Number.isFinite(cash) || cash < 0 || cash > 1e9) throw bad('Efectivo no válido.');
  return { start, base, cash };
}

export async function saveConfig(kv: KVNamespace, cfg: PracticaConfig): Promise<void> {
  await kv.put('practica', JSON.stringify(cfg));
}

/** Deja de practicar: sin cartera de base la tarea ya no pide nada. Las velas guardadas vencen solas. */
export async function deleteConfig(kv: KVNamespace): Promise<void> {
  await Promise.all([kv.delete('practica'), kv.delete('pr:idx')]);
}

function wanted(cfg: PracticaConfig, now: Date) {
  const symbols = practicaSymbols(cfg);
  return { symbols, groups: chunks(symbols), key: symbols.join(','), from: addDays(cfg.start, -PRACTICA_WARMUP_DAYS), target: lastClosedSession(now, EOD_SETTLE_MIN) };
}

function currentIndex(idx: Index | null, w: ReturnType<typeof wanted>): Index {
  if (idx && idx.key === w.key && idx.from === w.from && Array.isArray(idx.checked)) return idx;
  return { key: w.key, from: w.from, checked: w.groups.map(() => '') };
}

/**
 * Trae los cierres del primer registro al que le falta la última rueda. Un registro por pasada, y los pedidos de a uno
 * porque el contador de créditos se lee y escribe en KV. Si un símbolo falla, el registro queda para reintentar y solo
 * se vuelven a pedir los que faltaron.
 */
export async function refreshPractica(d: Deps): Promise<{ refreshed: string[]; errors: Record<string, string>; pending: number }> {
  const out = { refreshed: [] as string[], errors: {} as Record<string, string>, pending: 0 };
  const cfg = await readConfig(d.kv);
  if (!cfg) return out;
  const w = wanted(cfg, d.now);
  const idx = currentIndex(await d.kv.get<Index>('pr:idx', 'json'), w);
  const stale = w.groups.map((_, i) => i).filter((i) => (idx.checked[i] ?? '') < w.target);
  out.pending = stale.length;
  if (!stale.length) return out;

  const g = stale[0]!;
  const symbols = w.groups[g]!;
  const prev = await d.kv.get<Group>(groupKey(g), 'json');
  const rows: Record<string, PracticaRow[]> = {};
  // De lo guardado solo sirve lo que cubre la ventana de ahora: si el inicio se movió hacia atrás, se pide de nuevo.
  for (const s of symbols) {
    const old = prev?.rows?.[s];
    if (old?.length && old[0]![0] <= addDays(w.from, 7)) rows[s] = old;
  }
  const due = symbols.filter((s) => !rows[s] || rows[s]!.at(-1)![0] < w.target);
  if ((await creditsUsed(d.kv, d.now)) + due.length > DAILY_CREDIT_CAP) {
    for (const s of due) out.errors[s] = 'freno de créditos del día';
    return out;
  }
  const key = needKey(d.twelveKey, 'TWELVE_DATA_API_KEY', 'twelvedata');
  let spent = 0;
  let limited = false;
  for (const s of due) {
    try {
      // end_date no incluye ese día.
      const pts = await getDailySeries(s, w.from, addDays(w.target, 1), key, d.fetch);
      spent++;
      const got = pts
        .filter((p) => p.open != null && p.high != null && p.low != null)
        .map((p): PracticaRow => [p.date, p.open!, p.high!, p.low!, p.close]);
      if (got.length) {
        rows[s] = got;
        out.refreshed.push(s);
      } else out.errors[s] = 'sin datos';
    } catch (e) {
      out.errors[s] = e instanceof Error ? e.message : 'no respondió';
      // Con el límite por minuto no tiene sentido seguir: los demás fallarían igual.
      if (e instanceof ApiError && e.code === 'rate_limited') {
        limited = true;
        break;
      }
    }
  }
  if (spent) await spendCredits(d.kv, d.now, spent);
  if (out.refreshed.length) await d.kv.put(groupKey(g), JSON.stringify({ rows } satisfies Group), { expirationTtl: BARS_TTL_S });
  // Listo si se pidió todo sin errores: un símbolo que no cotizó ese día no se vuelve a pedir hasta la rueda siguiente.
  let done = due.every((s) => out.refreshed.includes(s));
  if (!done && !limited) {
    // Un símbolo que Twelve Data no tiene (mal escrito en la cartera de base) fallaría en cada pasada, cada 10 minutos:
    // al tercer intento se deja hasta la rueda siguiente. El panel avisa cuál falta.
    idx.tries = { ...idx.tries, [g]: (idx.tries?.[g] ?? 0) + 1 };
    if (idx.tries[g]! >= PRACTICA_MAX_TRIES) done = true;
  }
  if (done) {
    idx.checked[g] = w.target;
    if (idx.tries) delete idx.tries[g];
    out.pending--;
  }
  if (out.refreshed.length || done || !limited) await d.kv.put('pr:idx', JSON.stringify(idx), { expirationTtl: BARS_TTL_S });
  return out;
}

/**
 * Lo que pide el panel, ya como texto JSON: la cartera de base, hasta qué rueda debería haber datos y las velas. Los
 * registros se pegan tal cual (`groups` es una lista de `{rows: {símbolo: [[fecha, apertura, máximo, mínimo,
 * cierre], …]}}`) para no gastar procesador en leerlos y volver a escribirlos.
 */
export async function practicaView(kv: KVNamespace, now: Date): Promise<string> {
  const cfg = await readConfig(kv);
  if (!cfg) return JSON.stringify({ cfg: null });
  const w = wanted(cfg, now);
  const idx = currentIndex(await kv.get<Index>('pr:idx', 'json'), w);
  const loaded = w.groups.map((_, i) => i).filter((i) => idx.checked[i]);
  const texts = await Promise.all(loaded.map((i) => kv.get(groupKey(i), 'text')));
  const head = {
    cfg,
    target: w.target,
    symbols: w.symbols.length,
    /** Registros a los que les falta la última rueda (cada uno, hasta 4 símbolos). */
    pending: w.groups.filter((_, i) => (idx.checked[i] ?? '') < w.target).length,
    total: w.groups.length,
  };
  return `${JSON.stringify(head).slice(0, -1)},"groups":[${texts.filter((t): t is string => !!t).join(',')}]}`;
}
