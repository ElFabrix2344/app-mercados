import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  METHODS,
  REFERENCE,
  RULES,
  UNIVERSE,
  calendarOf,
  candidates,
  exitReason,
  flatFee,
  indicators,
  prepare,
  scoreboard,
  simulate,
  still,
  weekStart,
} from '../public/practica-core.js';

type Bar = { date: string; open: number; high: number; low: number; close: number };
type Row = [date: string, open: number, high: number, low: number, close: number];
type Expected = {
  quiet: number;
  accounts: Record<
    string,
    { value: number; fees: number; monthPnl: number; blocked: boolean; events: number; open: string[]; next: number; curve: number[]; ops: [string, string, string, number][] }
  >;
};

// Velas inventadas (caminata al azar con semilla fija) y lo que dio con ellas la implementación de referencia en
// Python, la misma con la que se hizo la prueba histórica. Si una regla cambia aquí sin cambiar allá, esto falla.
const fixture = JSON.parse(new TextDecoder().decode(readFileSync(new URL('./fixtures/practica.json', import.meta.url)))) as {
  universe: string[];
  cfg: { start: string; capital: number; base: Record<string, number>; cash: number };
  data: Record<string, Row[]>;
  expected: Expected;
};
const data: Record<string, Bar[]> = Object.fromEntries(
  Object.entries(fixture.data).map(([s, rows]) => [s, rows.map(([date, open, high, low, close]) => ({ date, open, high, low, close }))]),
);
const needed = [...fixture.universe, REFERENCE, ...Object.keys(fixture.cfg.base)];
const prep = prepare(data, needed, fixture.universe);

/** Días hábiles seguidos con una vela plana por cierre (máximo y mínimo a ±1 %). */
function flat(start: string, closes: number[]): Bar[] {
  const out: Bar[] = [];
  const t = new Date(`${start}T00:00:00Z`);
  for (const close of closes) {
    while (t.getUTCDay() === 0 || t.getUTCDay() === 6) t.setUTCDate(t.getUTCDate() + 1);
    out.push({ date: t.toISOString().slice(0, 10), open: close, high: close * 1.01, low: close * 0.99, close });
    t.setUTCDate(t.getUTCDate() + 1);
  }
  return out;
}

describe('práctica simulada: igual que la implementación de referencia', () => {
  it('la cartera quieta termina en el mismo valor', () => {
    const quiet = still(prep, fixture.cfg);
    expect(quiet[0]!.value).toBeCloseTo(fixture.cfg.capital, 6);
    expect(quiet.at(-1)!.value).toBeCloseTo(fixture.expected.quiet, 4);
  });

  for (const method of METHODS) {
    it(`${method}: mismas operaciones, comisiones y curva`, () => {
      const want = fixture.expected.accounts[method]!;
      const sim = simulate(prep, method as 'tendencia' | 'caidas', fixture.cfg)!;
      expect(sim.ops.map((o) => [o.symbol, o.entry, o.exit])).toEqual(want.ops.map((o) => o.slice(0, 3)));
      sim.ops.forEach((o, i) => expect(o.pnl).toBeCloseTo(want.ops[i]![3], 4));
      expect(sim.curve.at(-1)!.value).toBeCloseTo(want.value, 4);
      expect(sim.fees).toBeCloseTo(want.fees, 4);
      expect(sim.monthPnl).toBeCloseTo(want.monthPnl, 4);
      expect(sim.blocked).toBe(want.blocked);
      expect(sim.events).toHaveLength(want.events);
      expect(sim.positions.map((p) => p.symbol).sort()).toEqual(want.open);
      expect(sim.next).toHaveLength(want.next);
      sim.curve.filter((_, i) => i % 10 === 0).forEach((p, i) => expect(p.value).toBeCloseTo(want.curve[i]!, 4));
    });
  }

  it('el caso tiene con qué probar: hay operaciones ganadoras y perdedoras en los dos métodos', () => {
    for (const method of METHODS) {
      const ops = fixture.expected.accounts[method]!.ops;
      expect(ops.length).toBeGreaterThan(5);
      expect(ops.some((o) => o[3] > 0)).toBe(true);
      expect(ops.some((o) => o[3] < 0)).toBe(true);
    }
  });
});

describe('práctica simulada: las reglas', () => {
  it('cada compra arriesga cerca de 1 % de la cuenta y nunca pasa de un tercio', () => {
    for (const method of METHODS) {
      const sim = simulate(prep, method as 'tendencia' | 'caidas', fixture.cfg)!;
      const buys = sim.events.filter((e) => e.type === 'buy');
      expect(buys.length).toBeGreaterThan(0);
      for (const b of buys) {
        const at = sim.curve.findIndex((p) => p.date === b.date);
        const before = sim.curve[at - 1]!.value;
        expect(b.amount!).toBeLessThanOrEqual(RULES.maxShare * before + 1e-9);
        // El riesgo se fija con la cuenta del día en que se decidió: el anterior, o dos antes si hubo que vender el fondo.
        const decided = Math.max(before, sim.curve[Math.max(at - 2, 0)]!.value);
        const risk = (b.amount! / b.price!) * (b.price! - b.stop!);
        expect(risk).toBeLessThanOrEqual(RULES.risk * decided * 1.0001);
      }
    }
  });

  it('nunca hay más de tres posiciones abiertas ni dos del mismo símbolo', () => {
    for (const method of METHODS) {
      const sim = simulate(prep, method as 'tendencia' | 'caidas', fixture.cfg)!;
      const open = new Set<string>();
      for (const e of sim.events) {
        if (e.type === 'buy') {
          expect(open.has(e.symbol!)).toBe(false);
          open.add(e.symbol!);
        }
        if (e.type === 'sell') open.delete(e.symbol!);
        expect(open.size).toBeLessThanOrEqual(RULES.maxPositions);
      }
    }
  });

  it('una compra pagada con el fondo de referencia entra un día hábil después de venderlo', () => {
    const sim = simulate(prep, 'tendencia', fixture.cfg)!;
    const cal = calendarOf(prep, fixture.cfg.start);
    const fund = sim.events.find((e) => e.type === 'fund')!;
    const buy = sim.events.find((e) => e.type === 'buy' && e.symbol === fund.symbol && e.date > fund.date)!;
    expect(cal.indexOf(buy.date)).toBe(cal.indexOf(fund.date) + 1);
  });

  it('dos compras decididas el mismo día venden del fondo solo lo que cuestan las dos', () => {
    // Dos símbolos rompen su máximo el mismo día. Antes, la segunda compra no contaba lo vendido para la primera
    // (aún sin liquidar) y vendía el fondo otra vez por ese monto.
    const closes = [...new Array(215).fill(100), 105, 105, 105, 105];
    const bars = { AAA: flat('2025-01-06', closes), BBB: flat('2025-01-06', closes), VTI: flat('2025-01-06', closes.map(() => 50)) };
    const p = prepare(bars, ['AAA', 'BBB', 'VTI'], ['AAA', 'BBB']);
    const sim = simulate(p, 'tendencia', { start: bars.VTI[210]!.date, base: { VTI: 20 }, cash: 0 })!;
    const funds = sim.events.filter((e) => e.type === 'fund');
    const buys = sim.events.filter((e) => e.type === 'buy');
    expect(funds.map((e) => e.symbol)).toEqual(['AAA', 'BBB']);
    expect(funds[0]!.date).toBe(bars.VTI[216]!.date);
    expect(funds[1]!.date).toBe(funds[0]!.date);
    expect(buys.map((e) => e.date)).toEqual([bars.VTI[217]!.date, bars.VTI[217]!.date]);
    const sold = funds[0]!.amount! + funds[1]!.amount!;
    const bought = buys[0]!.amount! + buys[1]!.amount!;
    expect(sold).toBeGreaterThan(bought);
    expect(sold).toBeLessThan(bought * 1.03);
    expect(funds[1]!.amount!).toBeLessThan(funds[0]!.amount! * 1.01);
    // Lo que sobra es el margen de 2 %: no alcanza para devolverlo al fondo.
    expect(sim.events.some((e) => e.type === 'return')).toBe(false);
  });

  it('las señales salen en un orden fijo', () => {
    const cal = calendarOf(prep, fixture.cfg.start);
    for (const method of METHODS) {
      for (const d of cal) {
        const list = candidates(prep, method, d);
        const again = candidates(prep, method, d);
        expect(again.map((c) => c.symbol)).toEqual(list.map((c) => c.symbol));
        for (let i = 1; i < list.length; i++) {
          if (method === 'tendencia') expect(list[i - 1]!.mom!).toBeGreaterThanOrEqual(list[i]!.mom!);
          else expect(list[i - 1]!.rsi2!).toBeLessThanOrEqual(list[i]!.rsi2!);
        }
      }
    }
  });

  it('con el cierre bajo la salida de pérdida, la regla manda vender', () => {
    const bars = flat('2026-01-05', [...new Array(30).fill(100), 90]);
    const p = prepare({ AAA: bars }, ['AAA'], ['AAA']);
    const pos = { symbol: 'AAA', stop: 95 };
    expect(exitReason(p, 'tendencia', pos, bars[29]!.date, 3)).toBeNull();
    expect(exitReason(p, 'tendencia', pos, bars[30]!.date, 4)).toBe('stop');
  });

  it('en caídas se vende a los 10 días aunque no haya rebote', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 - i * 0.1);
    const bars = flat('2026-01-05', closes);
    const p = prepare({ AAA: bars }, ['AAA'], ['AAA']);
    const pos = { symbol: 'AAA', stop: 50 };
    expect(exitReason(p, 'caidas', pos, bars[29]!.date, 9)).toBeNull();
    expect(exitReason(p, 'caidas', pos, bars[29]!.date, 10)).toBe('tiempo');
  });

  it('sin capital fijo, la cuenta parte de lo que valía la cartera el día de inicio', () => {
    const { capital: _capital, ...cfg } = fixture.cfg;
    const quiet = still(prep, cfg);
    const d0 = fixture.cfg.start;
    const close = (s: string) => data[s]!.find((b) => b.date === d0)!.close;
    const total = Object.entries(cfg.base).reduce((a, [s, n]) => a + n * close(s), cfg.cash);
    expect(quiet[0]!.value).toBeCloseTo(total, 8);
    expect(simulate(prep, 'tendencia', cfg)!.curve[0]!.value).toBeCloseTo(total, 8);
  });
});

describe('práctica simulada: datos a medias', () => {
  it('solo cuenta hasta el último día que tienen todos los símbolos', () => {
    const cut = { ...data, DIS: data.DIS!.slice(0, -3) };
    const p = prepare(cut, needed, fixture.universe);
    expect(p.through).toBe(data.DIS!.at(-4)!.date);
    const cal = calendarOf(p, fixture.cfg.start);
    expect(cal[cal.length - 1]).toBe(p.through);
  });

  it('si falta un símbolo, el marcador lo dice en vez de calcular', () => {
    const { DIS: _dis, ...rest } = data;
    const s = scoreboard(rest, fixture.cfg, flatFee, fixture.universe);
    expect(s.ok).toBe(false);
    expect(s.missing).toEqual(['DIS']);
  });

  it('si el día de inicio no tiene datos, no hay cuenta', () => {
    expect(simulate(prep, 'tendencia', { ...fixture.cfg, start: '2026-03-29' })).toBeNull();
  });
});

describe('práctica simulada: el marcador', () => {
  const s = scoreboard(data, fixture.cfg, flatFee, fixture.universe);

  it('trae la cartera quieta y las dos cuentas, cada una contra la quieta', () => {
    expect(s.ok).toBe(true);
    expect(s.accounts!.map((a) => a.method)).toEqual(METHODS);
    for (const a of s.accounts!) {
      expect(a.vsQuiet).toBeCloseTo(a.value - s.quiet!.value, 8);
      expect(a.wins).toBeLessThanOrEqual(a.closed);
      expect(a.closedPnl).toBeCloseTo(a.ops.reduce((x, o) => x + o.pnl, 0), 8);
    }
  });

  it('«esta semana» se mide desde el último cierre de la semana anterior', () => {
    const curve = [
      { date: '2026-11-19', value: 100 },
      { date: '2026-11-20', value: 110 },
      { date: '2026-11-23', value: 120 },
      { date: '2026-11-24', value: 121 },
    ];
    expect(weekStart(curve)).toBe(110);
    expect(weekStart(curve.slice(0, 2))).toBe(100);
  });

  it('el universo son los 45 de la prueba histórica, sin el fondo de referencia', () => {
    expect(UNIVERSE).toHaveLength(45);
    expect(new Set(UNIVERSE).size).toBe(45);
    expect(UNIVERSE).not.toContain(REFERENCE);
  });

  it('los indicadores no miran el día de hoy para el máximo y el mínimo anteriores', () => {
    const bars = flat('2026-01-05', Array.from({ length: 40 }, (_, i) => 100 + i));
    const x = indicators(bars);
    expect(x.hh[39]).toBeCloseTo(bars[38]!.high, 10);
    expect(x.ll[39]).toBeCloseTo(bars[29]!.low, 10);
  });
});
