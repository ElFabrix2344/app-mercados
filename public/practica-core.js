// Práctica simulada (29 nov 2026; el usuario: «quiero que esto pueda ser más estandarizado»). Funciones puras, sin
// DOM, con pruebas (test/practica-core.test.ts), como bench-core.js y valuation-core.js.
//
// Dos cuentas de papel, una por método, que siguen una regla fija sin decisiones caso por caso y se comparan con
// dejar la cartera quieta. Cada cuenta parte de la misma cartera de base y:
//   1. con el cierre de cada día, vende lo que la regla manda vender;
//   2. toma las señales nuevas en el orden del método hasta llenar los cupos;
//   3. arriesga 1 % de la cuenta por operación y deja de comprar si las cerradas del mes pierden 6 %.
// Todo se ejecuta en la APERTURA siguiente. Como la cuenta es de efectivo, cada compra se paga vendiendo el fondo de
// referencia y entra un día después; al salir, el dinero vuelve a ese fondo.
//
// Nada de esto recomienda comprar o vender: dice qué hace una regla escrita de antemano, con dinero que no existe.
// La prueba histórica de estas mismas reglas (2019 a nov 2026) rindió menos que no tocar nada: por eso se practica.

/** ETF grandes del universo. */
export const ETFS = ['SPY', 'QQQ', 'IWM', 'DIA', 'XLK', 'XLF', 'XLE', 'XLV', 'XLY', 'XLP', 'XLI', 'XLU', 'XLB', 'XLRE', 'XLC'];
/** Las 30 mayores del S&P 500 a inicios de 2019 (lista aproximada), para no elegir con lo que hoy se sabe que subió. */
export const STOCKS = [
  'MSFT', 'AAPL', 'AMZN', 'GOOGL', 'BRK.B', 'META', 'JNJ', 'JPM', 'XOM', 'V',
  'WMT', 'BAC', 'PG', 'UNH', 'PFE', 'VZ', 'T', 'CVX', 'INTC', 'HD',
  'MRK', 'KO', 'CSCO', 'BA', 'MA', 'WFC', 'DIS', 'PEP', 'CMCSA', 'C',
];
/** Lo que las reglas pueden comprar. No cambia sin rehacer la prueba histórica. */
export const UNIVERSE = [...ETFS, ...STOCKS];
/** El fondo donde vive el dinero libre y del que sale el pago de cada compra. */
export const REFERENCE = 'VTI';
export const METHODS = ['tendencia', 'caidas'];

/** Las reglas, fijas. Son las de la prueba histórica: cambiarlas aquí cambia lo que se practica. */
export const RULES = {
  risk: 0.01, // parte de la cuenta que se arriesga por operación
  monthCap: 0.06, // pérdida en operaciones cerradas del mes que frena las compras
  maxPositions: 3,
  maxShare: 1 / 3, // tope de cada posición, como parte de la cuenta
  minBuy: 30, // por debajo de esto no se compra (la comisión pesaría demasiado)
  minFund: 10,
  sweepMin: 25, // efectivo libre a partir del cual vuelve al fondo de referencia
  high: 20, // tendencia: máximo de N días que hay que superar
  low: 10, // tendencia: mínimo de N días que manda vender
  trend: 200, // media que define «viene subiendo»
  rsiMax: 10, // caídas: RSI de 2 días por debajo de esto
  maxDays: 10, // caídas: días sin rebote antes de vender
  momentum: 60, // tendencia: días para ordenar las señales por fuerza
  k: { tendencia: 2, caidas: 3 }, // distancia a la salida de pérdida, en veces el movimiento diario típico (ATR 14)
};

/**
 * Un movimiento de una cuenta: compra, venta, venta del fondo de referencia para pagar una compra ('fund'), devolución
 * del efectivo al fondo ('return'), tope del mes alcanzado ('cap') o compra que no se pudo hacer ('skip').
 * @typedef {{date:string, type:'buy'|'sell'|'fund'|'hold'|'return'|'cap'|'skip', symbol?:string, price?:number, amount?:number, stop?:number, reason?:string, pnl?:number}} PracticaEvent
 */

/** Comisión de Hapi por orden en fracciones (oct. 2026) más la tasa de la SEC en las ventas. */
export function flatFee(side, amount) {
  return 0.15 + (side === 'sell' ? amount * 0.0000206 : 0);
}

function smaOf(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/**
 * Los indicadores de un símbolo, alineados con sus velas.
 * @param {{date:string, open:number, high:number, low:number, close:number}[]} bars En orden de fecha.
 */
export function indicators(bars) {
  const n = bars.length;
  const o = bars.map((b) => b.open);
  const h = bars.map((b) => b.high);
  const l = bars.map((b) => b.low);
  const c = bars.map((b) => b.close);

  // ATR de 14 días (Wilder): el movimiento diario típico, contando los saltos entre un cierre y la apertura.
  const atr = new Array(n).fill(null);
  let prev = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const tr = i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    if (i < 14) {
      sum += tr;
      if (i === 13) {
        prev = sum / 14;
        atr[i] = prev;
      }
    } else {
      prev = (prev * 13 + tr) / 14;
      atr[i] = prev;
    }
  }

  // RSI de 2 días (Wilder).
  const rsi2 = new Array(n).fill(null);
  let g = 0;
  let p = 0;
  for (let i = 1; i < n; i++) {
    const ch = c[i] - c[i - 1];
    const up = Math.max(ch, 0);
    const down = Math.max(-ch, 0);
    if (i === 1) {
      g = up;
      p = down;
    } else {
      g = (g + up) / 2;
      p = (p + down) / 2;
    }
    if (i >= 2) rsi2[i] = p === 0 ? 100 : 100 - 100 / (1 + g / p);
  }

  const hh = new Array(n).fill(null);
  const ll = new Array(n).fill(null);
  const mom = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (i >= RULES.high) {
      let v = h[i - 1];
      for (let j = i - RULES.high; j < i - 1; j++) v = Math.max(v, h[j]);
      hh[i] = v;
    }
    if (i >= RULES.low) {
      let v = l[i - 1];
      for (let j = i - RULES.low; j < i - 1; j++) v = Math.min(v, l[j]);
      ll[i] = v;
    }
    if (i >= RULES.momentum) mom[i] = c[i] / c[i - RULES.momentum] - 1;
  }

  const idx = new Map();
  bars.forEach((b, i) => idx.set(b.date, i));
  return { dates: bars.map((b) => b.date), idx, o, h, l, c, atr, rsi2, hh, ll, mom, sma200: smaOf(c, RULES.trend), sma5: smaOf(c, 5) };
}

/**
 * Prepara las velas de todos los símbolos. `through` es el último día que tienen TODOS: mientras la tarea diaria va
 * trayendo los cierres de a pocos, unos símbolos ya tienen el día nuevo y otros no, y con fechas mezcladas las
 * cuentas saldrían mal.
 * @param {Record<string, {date:string, open:number, high:number, low:number, close:number}[]>} data
 * @param {string[]} [needed] Símbolos que tienen que estar (por defecto, el universo y el fondo de referencia).
 * @param {string[]} [universe] Lo que las reglas pueden comprar (solo las pruebas usan otro).
 */
export function prepare(data, needed = [...UNIVERSE, REFERENCE], universe = UNIVERSE) {
  const ind = {};
  const missing = [];
  let through = null;
  for (const s of new Set(needed)) {
    const bars = data[s];
    if (!bars || !bars.length) {
      missing.push(s);
      continue;
    }
    ind[s] = indicators(bars);
    const last = bars[bars.length - 1].date;
    if (through === null || last < through) through = last;
  }
  return { ind, through, missing, universe };
}

/** Lectura de un valor del día `date` (null si ese símbolo no tiene ese día). */
function at(prep, s, date) {
  const x = prep.ind[s];
  const i = x ? x.idx.get(date) : undefined;
  return i === undefined ? null : { x, i };
}

/** ¿Hay señal de compra de `method` en `s` con el cierre de `date`? Devuelve la lectura o null. */
export function signal(prep, method, s, date) {
  const r = at(prep, s, date);
  if (!r) return null;
  const { x, i } = r;
  if (x.sma200[i] === null || x.atr[i] === null) return null;
  if (method === 'tendencia') {
    if (x.hh[i] === null || !(x.c[i] > x.hh[i] && x.c[i] > x.sma200[i])) return null;
  } else if (x.rsi2[i] === null || !(x.rsi2[i] < RULES.rsiMax && x.c[i] > x.sma200[i])) return null;
  return { symbol: s, close: x.c[i], atr: x.atr[i], rsi2: x.rsi2[i], mom: x.mom[i] };
}

/**
 * Las señales del día en el orden fijo del método: en tendencia, primero la que más subió en 60 días; en caídas,
 * primero la caída más extrema. El símbolo desempata, para que el orden nunca dependa del azar.
 */
export function candidates(prep, method, date, exclude = new Set()) {
  const out = [];
  for (const s of prep.universe) {
    if (exclude.has(s)) continue;
    const sig = signal(prep, method, s, date);
    if (sig) out.push(sig);
  }
  const key = (x) => (method === 'tendencia' ? -(x.mom ?? 0) : x.rsi2);
  return out.sort((a, b) => key(a) - key(b) || (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
}

/** Por qué la regla manda vender una posición con el cierre de `date` ('stop' | 'canal' | 'rebote' | 'tiempo'), o null. */
export function exitReason(prep, method, pos, date, days) {
  const r = at(prep, pos.symbol, date);
  if (!r) return null;
  const { x, i } = r;
  if (x.c[i] <= pos.stop) return 'stop';
  if (method === 'tendencia' && x.ll[i] !== null && x.c[i] < x.ll[i]) return 'canal';
  if (method === 'caidas' && x.sma5[i] !== null && x.c[i] > x.sma5[i]) return 'rebote';
  if (method === 'caidas' && days >= RULES.maxDays) return 'tiempo';
  return null;
}

/** Días de la simulación: los del fondo de referencia desde `start` hasta el último que tienen todos. */
export function calendarOf(prep, start) {
  const ref = prep.ind[REFERENCE];
  if (!ref || !prep.through) return [];
  return ref.dates.filter((d) => d >= start && d <= prep.through);
}

/** Último cierre conocido de `s` hasta `date` (para valorizar aunque ese día no haya cotizado). */
function closeAt(prep, s, date) {
  const x = prep.ind[s];
  if (!x) return 0;
  let i = x.idx.get(date);
  if (i === undefined) {
    i = x.dates.length - 1;
    while (i >= 0 && x.dates[i] > date) i--;
  }
  return i < 0 ? 0 : x.c[i];
}

/** La cartera de base con los precios del día de inicio. Sin `capital`, vale lo que valía ese día; con él, se lleva a ese monto. */
function scaled(prep, cfg, d0) {
  let total = cfg.cash ?? 0;
  for (const [s, n] of Object.entries(cfg.base)) total += n * closeAt(prep, s, d0);
  const capital = cfg.capital ?? total;
  const k = total > 0 ? capital / total : 0;
  const base = {};
  for (const [s, n] of Object.entries(cfg.base)) base[s] = n * k;
  return { base, cash: (cfg.cash ?? 0) * k, capital };
}

/**
 * La cartera de base sin tocar: la vara contra la que se mide cada cuenta.
 * @param {{start:string, capital?:number, base:Record<string, number>, cash?:number}} cfg
 * @returns {{date:string, value:number}[]}
 */
export function still(prep, cfg) {
  const cal = calendarOf(prep, cfg.start);
  if (!cal.length || cal[0] !== cfg.start) return [];
  const { base, cash } = scaled(prep, cfg, cal[0]);
  return cal.map((d) => {
    let value = cash;
    for (const [s, n] of Object.entries(base)) value += n * closeAt(prep, s, d);
    return { date: d, value };
  });
}

/**
 * Una cuenta de papel que sigue `method` desde `cfg.start`. No guarda estado: se rehace entera cada vez.
 * @param {ReturnType<typeof prepare>} prep
 * @param {'tendencia'|'caidas'} method
 * @param {{start:string, capital?:number, base:Record<string, number>, cash?:number}} cfg La cartera de base debe incluir el fondo de referencia.
 * @param {(side:'buy'|'sell', amount:number) => number} [fee]
 */
export function simulate(prep, method, cfg, fee = flatFee) {
  const cal = calendarOf(prep, cfg.start);
  if (!cal.length || cal[0] !== cfg.start) return null;
  const k = RULES.k[method];
  const ref = prep.ind[REFERENCE];
  const init = scaled(prep, cfg, cal[0]);
  const base = init.base;
  let cash = init.cash;
  const capital = init.capital;
  let unsettled = 0;
  const pos = {};
  const pending = [];
  const ops = [];
  /** @type {PracticaEvent[]} */
  const events = [];
  const curve = [{ date: cal[0], value: capital }];
  let fees = 0;
  let equityPrev = capital;
  let month = cal[0].slice(0, 7);
  let monthStart = capital;
  let monthPnl = 0;
  let blocked = false;

  const buy = (e, d, i) => {
    const r = at(prep, e.symbol, d);
    if (!r) {
      events.push({ date: d, type: 'skip', symbol: e.symbol });
      return;
    }
    const o = r.x.o[r.i];
    const f = fee('buy', e.plan);
    const cost = Math.min((e.risk / (k * e.atr)) * o, RULES.maxShare * equityPrev, cash - f);
    if (cost < RULES.minBuy) {
      events.push({ date: d, type: 'skip', symbol: e.symbol });
      return;
    }
    const n = cost / o;
    cash -= cost + f;
    fees += f;
    const stop = o - k * e.atr;
    pos[e.symbol] = { symbol: e.symbol, n, entry: o, stop, i, date: d, risk: n * k * e.atr, fee: f };
    events.push({ date: d, type: 'buy', symbol: e.symbol, price: o, amount: cost, stop });
  };

  for (let i = 1; i < cal.length; i++) {
    const d = cal[i];
    const p = cal[i - 1];
    if (d.slice(0, 7) !== month) {
      month = d.slice(0, 7);
      monthStart = equityPrev;
      monthPnl = 0;
      blocked = false;
    }
    cash += unsettled;
    unsettled = 0;

    for (const s of Object.keys(pos)) {
      const q = pos[s];
      const reason = exitReason(prep, method, q, p, i - 1 - q.i);
      const r = reason ? at(prep, s, d) : null;
      if (!r) continue;
      const o = r.x.o[r.i];
      delete pos[s];
      const gross = q.n * o;
      const f = fee('sell', gross);
      unsettled += gross - f;
      fees += f;
      const pnl = (o - q.entry) * q.n - q.fee - f;
      monthPnl += pnl;
      ops.push({ symbol: s, entry: q.date, exit: d, entryPrice: q.entry, exitPrice: o, amount: q.n * q.entry, pnl, r: pnl / q.risk, days: i - q.i, reason });
      events.push({ date: d, type: 'sell', symbol: s, price: o, reason, pnl });
      if (monthPnl <= -RULES.monthCap * monthStart && !blocked) {
        blocked = true;
        events.push({ date: d, type: 'cap' });
      }
    }

    for (const e of pending.filter((x) => x.i === i)) {
      pending.splice(pending.indexOf(e), 1);
      buy(e, d, i);
    }

    if (!blocked) {
      const taken = new Set([...Object.keys(pos), ...pending.map((e) => e.symbol)]);
      for (const sig of candidates(prep, method, p, taken)) {
        if (Object.keys(pos).length + pending.length >= RULES.maxPositions) break;
        const risk = RULES.risk * equityPrev;
        const plan = Math.min((risk / (k * sig.atr)) * sig.close, RULES.maxShare * equityPrev);
        const e = { symbol: sig.symbol, atr: sig.atr, risk, plan, i: i + 1, need: plan + fee('buy', plan) };
        // Lo que quedará libre mañana: el efectivo más lo vendido hoy (se liquida mañana), menos lo ya apartado para
        // las compras pendientes. Sin contar lo vendido hoy, la segunda compra del día vendía el fondo dos veces.
        const free = cash + unsettled - pending.reduce((a, x) => a + x.need, 0);
        if (Math.min(cash, free) >= e.need) {
          buy(e, d, i);
          continue;
        }
        if (free >= e.need) {
          pending.push(e);
          events.push({ date: d, type: 'hold', symbol: sig.symbol });
          continue;
        }
        const ri = ref.idx.get(d);
        const oRef = ref.o[ri];
        const sell = Math.min((e.need - free) * 1.02, (base[REFERENCE] ?? 0) * oRef);
        if (sell < RULES.minFund) {
          events.push({ date: d, type: 'skip', symbol: sig.symbol });
          continue;
        }
        base[REFERENCE] -= sell / oRef;
        const f = fee('sell', sell);
        unsettled += sell - f;
        fees += f;
        pending.push(e);
        events.push({ date: d, type: 'fund', symbol: sig.symbol, amount: sell });
      }
    }

    if (!pending.length && cash > RULES.sweepMin) {
      const f = fee('buy', cash);
      events.push({ date: d, type: 'return', amount: cash - f });
      base[REFERENCE] = (base[REFERENCE] ?? 0) + (cash - f) / ref.o[ref.idx.get(d)];
      fees += f;
      cash = 0;
    }

    let equity = cash + unsettled;
    for (const [s, n] of Object.entries(base)) equity += n * closeAt(prep, s, d);
    for (const q of Object.values(pos)) equity += q.n * closeAt(prep, q.symbol, d);
    curve.push({ date: d, value: equity });
    equityPrev = equity;
  }

  // Lo que la regla hará en la próxima apertura, con el último cierre.
  const u = cal[cal.length - 1];
  const n = cal.length - 1;
  const next = [];
  const leaving = new Set();
  const positions = Object.values(pos).map((q) => {
    const close = closeAt(prep, q.symbol, u);
    const reason = exitReason(prep, method, q, u, n - q.i);
    if (reason) {
      leaving.add(q.symbol);
      next.push({ type: 'sell', symbol: q.symbol, reason });
    }
    return { symbol: q.symbol, since: q.date, entry: q.entry, close, pct: close / q.entry - 1, pnl: (close - q.entry) * q.n, stop: q.stop, days: n - q.i, reason };
  });
  for (const e of pending) next.push({ type: 'buy', symbol: e.symbol });
  if (!blocked) {
    const room = RULES.maxPositions - (positions.length - leaving.size) - pending.length;
    const taken = new Set([...Object.keys(pos).filter((s) => !leaving.has(s)), ...pending.map((e) => e.symbol)]);
    // Estimado con el cierre: lo que salga mañana también paga compras, así que no siempre hay que vender el fondo.
    let free = cash + unsettled - pending.reduce((a, x) => a + x.need, 0);
    for (const q of Object.values(pos)) {
      if (!leaving.has(q.symbol)) continue;
      const gross = q.n * closeAt(prep, q.symbol, u);
      free += gross - fee('sell', gross);
    }
    for (const sig of candidates(prep, method, u, taken).slice(0, Math.max(room, 0))) {
      const amount = Math.min(((RULES.risk * equityPrev) / (k * sig.atr)) * sig.close, RULES.maxShare * equityPrev);
      const need = amount + fee('buy', amount);
      const short = Math.max(need - free, 0);
      free = Math.max(free - need, 0);
      const sell = short >= RULES.minFund ? short * 1.02 : 0;
      next.push({ type: 'fund', symbol: sig.symbol, amount, sell, close: sig.close, stop: sig.close - k * sig.atr });
    }
  }
  return { method, curve, positions, ops, events, next, fees, monthPnl, monthStart, blocked };
}

/** Valor al último cierre de la semana anterior (el inicial si la cuenta empezó esta semana). */
export function weekStart(curve) {
  if (!curve.length) return null;
  const monday = (date) => {
    const t = new Date(`${date}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
    return t.toISOString().slice(0, 10);
  };
  const week = monday(curve[curve.length - 1].date);
  for (let i = curve.length - 1; i >= 0; i--) if (monday(curve[i].date) !== week) return curve[i].value;
  return curve[0].value;
}

/**
 * El marcador completo: la cartera quieta y las dos cuentas, con lo que hace falta para mostrarlo.
 * @param {Record<string, {date:string, open:number, high:number, low:number, close:number}[]>} data
 * @param {{start:string, capital?:number, base:Record<string, number>, cash?:number}} cfg
 */
export function scoreboard(data, cfg, fee = flatFee, universe = UNIVERSE) {
  const needed = [...universe, REFERENCE, ...Object.keys(cfg.base)];
  const prep = prepare(data, needed, universe);
  const quiet = still(prep, cfg);
  if (prep.missing.length || !quiet.length) return { ok: false, missing: prep.missing, through: prep.through };
  const row = (curve) => {
    const value = curve[curve.length - 1].value;
    return { value, total: value / curve[0].value - 1, week: value / weekStart(curve) - 1 };
  };
  const accounts = METHODS.map((m) => {
    const sim = /** @type {NonNullable<ReturnType<typeof simulate>>} */ (simulate(prep, m, cfg, fee));
    const wins = sim.ops.filter((o) => o.pnl > 0).length;
    return { ...sim, ...row(sim.curve), vsQuiet: sim.curve[sim.curve.length - 1].value - quiet[quiet.length - 1].value, closed: sim.ops.length, wins, closedPnl: sim.ops.reduce((a, o) => a + o.pnl, 0) };
  });
  return { ok: true, through: prep.through, days: quiet.length - 1, capital: quiet[0].value, quiet: { curve: quiet, ...row(quiet) }, accounts };
}
