// Datos ficticios para desarrollo local (MOCK_DATA=true y DEV_MODE=true en localhost).
// Son caminatas aleatorias con semilla fija: sirven para ver el diseño, no son precios reales.

import type { GameStorage, Who } from './game/juego';
import type { Minijuegos } from './game/minijuegos';
import type { GamesInput } from './game/series';
import type { EarningsRelease } from './lib/finnhub';
import { CHOICES, questionsAt, readyToResolve, resolve, type ForecastValue } from './lib/forecasts';
import { usMarketOpen } from './lib/market-hours';
import { addDays, isoDate } from './lib/num';
import type { Filing, SecMatch } from './lib/sec';
import type { DailyPoint, IntradayBar, Quote, QuoteBatch } from './lib/twelvedata';
import type { CompanyResult } from './services/company';
import { gradeFactors, type FactorsResult } from './services/factors';
import { fiscalYear, SEC_QUARTERS, SEC_YEARS, sumQuarters, type FinancialPeriod, type FinancialsData, type FinancialYear } from './services/financials';
import type { FilingsData } from './services/filings';
import { piotroski, qualityYears, type QualityData, type YearInputs } from './services/quality';
import { getEodList, shapeEod, summarizeHistory, type EodRow, type EodView } from './services/eod';
import { computeThermometer, THERMO_SYMBOL, type Thermometer } from './services/thermometer';
import type { CryptoReply, CryptoSeries } from './services/crypto';
import { buildCot, COT_MARKETS, type CotData } from './services/cot';
import type { CotRow } from './lib/cftc';
import { shapeSmv, type SmvView } from './services/smv';
import type { PmData } from './services/polymarket';
import type { FundamentalsData } from './services/fundamentals';
import type { PmEvent } from './lib/polymarket';
import type { Entry, Results } from './services/forecasts';
import { EARNINGS_AHEAD_DAYS, shapeCompanies, type CompanyCalendar } from './services/earnings';
import type { NewsData, NewsGroup, NewsItem } from './services/news';
import type { PriceSource } from './services/portfolio';
import { PRACTICA_WARMUP_DAYS, practicaSymbols, readConfig, type PracticaConfig, type PracticaRow } from './services/practica';
import type { SummaryStore } from './services/summary';
import {
  DEFAULT_RANGE,
  getWatchlist,
  shapeCompare,
  shapeHistory,
  shapeIntraday,
  type IntradayData,
  type IntradayRange,
  summarize,
  type Bar,
  type CompareResult,
  type CurveData,
  type Fresh,
  type HistoryResult,
  type MarketSeries,
  type PeruData,
  type PeruMarkets,
  type QuotesData,
  type Range,
  type UsaData,
} from './services/market';

// beta: cuánto sigue cada símbolo a un «mercado» común, para que las correlaciones de prueba sean creíbles.
const BASE: Record<string, { name: string; exchange: string; currency: string; start: number; vol: number; beta: number; crypto?: boolean }> = {
  BAP: { name: 'Credicorp Ltd.', exchange: 'NYSE', currency: 'USD', start: 250, vol: 0.018, beta: 0.6 },
  SCCO: { name: 'Southern Copper Corp.', exchange: 'NYSE', currency: 'USD', start: 100, vol: 0.022, beta: 0.65 },
  BVN: { name: 'Buenaventura', exchange: 'NYSE', currency: 'USD', start: 15, vol: 0.028, beta: 0.45 },
  SPY: { name: 'SPDR S&P 500 ETF', exchange: 'NYSE', currency: 'USD', start: 560, vol: 0.01, beta: 0.95 },
  'USD/PEN': { name: 'Dólar / Sol', exchange: 'Forex', currency: 'PEN', start: 3.7, vol: 0.003, beta: -0.35 },
  'BTC/USD': { name: 'Bitcoin / Dólar', exchange: 'Binance', currency: 'USD', start: 65000, vol: 0.03, beta: 0.35, crypto: true },
  // Para el buscador: las que más se buscan (precios inventados).
  AAPL: { name: 'Apple Inc.', exchange: 'NASDAQ', currency: 'USD', start: 190, vol: 0.016, beta: 0.9 },
  NVDA: { name: 'NVIDIA Corporation', exchange: 'NASDAQ', currency: 'USD', start: 110, vol: 0.03, beta: 1 },
  MELI: { name: 'MercadoLibre, Inc.', exchange: 'NASDAQ', currency: 'USD', start: 1700, vol: 0.024, beta: 0.8 },
  'BRK.B': { name: 'Berkshire Hathaway Inc. Class B', exchange: 'NYSE', currency: 'USD', start: 420, vol: 0.009, beta: 0.7 },
  KO: { name: 'Coca-Cola Company (The)', exchange: 'NYSE', currency: 'USD', start: 62, vol: 0.009, beta: 0.4 },
  // Cripto de la sección «Cripto» (CoinGecko).
  'CG:bitcoin': { name: 'Bitcoin', exchange: 'CoinGecko', currency: 'USD', start: 60000, vol: 0.03, beta: 0.35, crypto: true },
  'CG:ethereum': { name: 'Ethereum', exchange: 'CoinGecko', currency: 'USD', start: 2600, vol: 0.038, beta: 0.4, crypto: true },
  'CG:solana': { name: 'Solana', exchange: 'CoinGecko', currency: 'USD', start: 140, vol: 0.05, beta: 0.4, crypto: true },
  'CG:ripple': { name: 'XRP', exchange: 'CoinGecko', currency: 'USD', start: 0.55, vol: 0.045, beta: 0.3, crypto: true },
  // Series del BCRP (cobre en US$/lb, oro en US$/oz, reservas en millones de US$, índice BVL).
  'BCRP:COBRE': { name: 'Cobre', exchange: 'BCRP', currency: 'USD', start: 4.4, vol: 0.014, beta: 0.4 },
  'BCRP:ORO': { name: 'Oro', exchange: 'BCRP', currency: 'USD', start: 2900, vol: 0.009, beta: -0.1 },
  'BCRP:PLATA': { name: 'Plata', exchange: 'BCRP', currency: 'USD', start: 33, vol: 0.016, beta: 0 },
  'BCRP:ZINC': { name: 'Zinc', exchange: 'BCRP', currency: 'USD', start: 1.3, vol: 0.013, beta: 0.35 },
  'BCRP:PETROLEO': { name: 'Petróleo WTI', exchange: 'BCRP', currency: 'USD', start: 72, vol: 0.02, beta: 0.3 },
  'BCRP:RIN': { name: 'Reservas', exchange: 'BCRP', currency: 'USD', start: 80000, vol: 0.002, beta: 0.1 },
  'BCRP:BVL': { name: 'BVL', exchange: 'BCRP', currency: 'PEN', start: 30000, vol: 0.011, beta: 0.5 },
  // Tasas (%): bono peruano a 10 años en soles y en dólares, y Tesoro de EE. UU. a 10 años.
  'BCRP:BONO10PEN': { name: 'Bono 10 años S/', exchange: 'BCRP', currency: 'PEN', start: 6.6, vol: 0.004, beta: 0.2 },
  'BCRP:BONO10USD': { name: 'Bono 10 años US$', exchange: 'BCRP', currency: 'USD', start: 6.0, vol: 0.004, beta: 0.2 },
  'BCRP:UST10': { name: 'Tesoro 10 años', exchange: 'BCRP', currency: 'USD', start: 4.8, vol: 0.004, beta: 0.1 },
};

function seedOf(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function info(symbol: string) {
  return BASE[symbol] ?? { name: symbol, exchange: 'NYSE', currency: 'USD', start: 50, vol: 0.02, beta: 0.5 };
}

/** Ruido con media 0 y desviación ~1. */
const noise = (rand: () => number) => (rand() + rand() + rand() - 1.5) * 2;

/** Volumen diario típico de prueba; las divisas y las series del BCRP no tienen. */
const MOCK_VOLUME: Record<string, number> = { BAP: 300_000, SCCO: 1_200_000, BVN: 900_000, SPY: 60_000_000, 'BTC/USD': 25_000 };

function walk(symbol: string, now: Date): DailyPoint[] {
  const meta = info(symbol);
  const rand = rng(seedOf(symbol));
  // Apertura, máximo, mínimo y volumen salen de otra semilla: los cierres no cambian.
  const extra = rng(seedOf(`${symbol}:velas`));
  const traded = meta.exchange !== 'Forex' && meta.exchange !== 'BCRP';
  const baseVolume = MOCK_VOLUME[symbol] ?? 1_000_000;
  const idio = Math.sqrt(1 - meta.beta ** 2);
  const today = isoDate(now);
  const pts: DailyPoint[] = [];
  let price = meta.start;
  let prevClose = meta.start;
  // 5 años, como el historial real.
  for (let d = addDays(today, -1840); d < today; d = addDays(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (!meta.crypto && (dow === 0 || dow === 6)) continue;
    const market = noise(rng(seedOf(`mercado${d}`)));
    const shock = (meta.beta * market + idio * noise(rand)) * meta.vol + meta.vol * 0.06;
    price = Math.max(price * (1 + shock), meta.start * 0.2);
    const close = Number(price.toPrecision(6));
    const open = Number((prevClose * (1 + noise(extra) * meta.vol * 0.3)).toPrecision(6));
    const wick = () => Math.abs(noise(extra)) * meta.vol * 0.4;
    const high = Number((Math.max(open, close) * (1 + wick())).toPrecision(6));
    const low = Number((Math.min(open, close) * (1 - wick())).toPrecision(6));
    // Más volumen los días de movimientos grandes.
    const volume = traded ? Math.round(baseVolume * (1 + Math.abs(shock) * 25) * (0.6 + extra() * 0.8)) : null;
    pts.push({ date: d, close, open, high, low, volume });
    prevClose = close;
  }
  return pts;
}

const mockPoints = (symbol: string, now: Date) => walk(symbol, now).map((p) => [p.date, p.close] as [string, number]);

function fresh<T>(data: T, now: Date): Fresh<T> {
  return { data, fetchedAt: now.toISOString(), stale: false, note: 'Datos de prueba' };
}

/** Flujos y balance de prueba, coherentes con los resultados de prueba (los bancos, sin flujo de caja libre). */
export function mockFundamentals(symbol: string, now: Date): Fresh<FundamentalsData> {
  const fin = mockFinancials(symbol, now).data;
  const rand = rng(seedOf(`secx${symbol}`));
  const row = (y: { end: string; revenue: number | null; netIncome: number | null }) => {
    const rev = y.revenue;
    return {
      year: fiscalYear(y.end),
      end: y.end,
      ocf: rev === null ? null : Math.round((y.netIncome ?? 0) * 1.25 + rev * 0.05),
      capex: rev === null ? null : Math.round(rev * (0.05 + rand() * 0.04)),
      da: rev === null ? null : Math.round(rev * 0.05),
      cash: rev === null ? null : Math.round(rev * (0.1 + rand() * 0.1)),
      debt: rev === null ? null : Math.round(rev * (0.2 + rand() * 0.3)),
      equity: Math.round((rev ?? 5e9) * (0.7 + rand() * 0.5)),
      assets: Math.round((rev ?? 5e9) * 2),
    };
  };
  const years = fin.years.slice(-6).map(row);
  // Lo más nuevo: los flujos de los últimos 12 meses y el balance del último trimestre (sin trimestres, no hay).
  const latest = fin.ttm ? row(fin.ttm) : null;
  return fresh({ symbol, cik: fin.cik, standard: fin.standard, currency: fin.currency, years: fin.cik ? years : [], latest: fin.cik ? latest : null }, now);
}

/** Calidad de prueba: las líneas que faltan se inventan y el puntaje sale de las cuentas de verdad (services/quality.ts). */
export function mockQuality(symbol: string, now: Date): Fresh<QualityData> {
  const fin = mockFinancials(symbol, now).data;
  const fund = mockFundamentals(symbol, now).data;
  const rand = rng(seedOf(`secq${symbol}`));
  const sharesNow = fin.shares.at(-1)?.value ?? 1e9;
  const all = fin.years.slice(-6);
  const inputs: YearInputs[] = all.map((y, i) => {
    const f = fund.years.find((x) => x.end === y.end);
    const rev = y.revenue;
    const ni = y.netIncome;
    const pretax = ni === null ? null : Math.round(ni / 0.74);
    return {
      year: y.year,
      end: y.end,
      revenue: rev,
      operatingIncome: y.operatingIncome,
      netIncome: ni,
      ocf: f?.ocf ?? null,
      capex: f?.capex ?? null,
      cash: f?.cash ?? null,
      debt: f?.debt ?? null,
      equity: f?.equity ?? null,
      assets: f?.assets ?? null,
      assetsCurrent: rev === null || !f?.assets ? null : Math.round(f.assets * (0.3 + rand() * 0.1)),
      liabilitiesCurrent: rev === null || !f?.assets ? null : Math.round(f.assets * (0.15 + rand() * 0.08)),
      grossProfit: rev === null ? null : Math.round(rev * (0.38 + rand() * 0.08)),
      tax: pretax === null ? null : Math.round(pretax * 0.26),
      pretax,
      buybacks: ni === null || rev === null ? null : Math.round(Math.max(0, ni) * 0.25),
      dividends: ni === null ? null : Math.round(Math.max(0, ni) * 0.4),
      sbc: rev === null ? null : Math.round(rev * 0.008),
      // Menos acciones cada año: la empresa de prueba recompra.
      shares: Math.round(sharesNow * (1 + 0.012 * (all.length - 1 - i))),
    };
  });
  const [p, t] = [inputs.at(-2), inputs.at(-1)];
  return fresh(
    { symbol, cik: fin.cik, name: fin.name, standard: fin.standard, currency: fin.currency, years: fin.cik ? qualityYears(inputs) : [], piotroski: fin.cik && t && p ? piotroski(t, p) : null },
    now,
  );
}

/** Reportes de prueba: lo que una empresa de EE. UU. presenta en un año (o, para BAP, una extranjera con 20-F y 6-K). */
export function mockFilings(symbol: string, now: Date): Fresh<FilingsData> {
  if (MOCK_ETFS.has(symbol)) return fresh({ symbol, cik: null, company: null, filings: [], insiders: null, earnings: [] }, now);
  const fin = mockFinancials(symbol, now).data;
  const today = isoDate(now);
  const year = Number(today.slice(0, 4));
  const foreign = fin.foreign;
  // Direcciones con la forma de las de EDGAR (…/data/<empresa>/<número del reporte, 18 dígitos>/<documento>), inventadas.
  const f = (form: string, kind: Filing['kind'], date: string, period: string | null, items: string[] = []): Filing => {
    const [y, m, d] = date.split('-') as [string, string, string];
    const id = `0001104659${y.slice(2)}${m}${d}${String(form.length).padStart(2, '0')}`;
    const doc = `${symbol.toLowerCase()}-${y}${m}${d}x${form.toLowerCase().replace(/[^a-z0-9]/g, '')}.htm`;
    return { form, kind, date, period, items, url: `https://www.sec.gov/Archives/edgar/data/${fin.cik ?? 0}/${id}/${doc}` };
  };
  const list: Filing[] = foreign
    ? [
        f('6-K', 'evento', addDays(today, -6), addDays(today, -7)),
        f('6-K', 'evento', addDays(today, -31), addDays(today, -31)),
        f('6-K', 'evento', addDays(today, -95), addDays(today, -96)),
        f('20-F', 'anual', `${year}-04-28`, `${year - 1}-12-31`),
        f('6-K', 'evento', `${year}-02-10`, `${year}-02-09`),
        f('20-F', 'anual', `${year - 1}-04-27`, `${year - 2}-12-31`),
      ]
    : [
        f('10-Q', 'trimestral', `${year}-10-30`, `${year}-09-30`),
        f('8-K', 'evento', `${year}-10-21`, `${year}-10-20`, ['2.02']),
        f('8-K', 'evento', `${year}-09-02`, `${year}-08-29`, ['5.02']),
        f('10-Q', 'trimestral', `${year}-07-31`, `${year}-06-30`),
        f('8-K', 'evento', `${year}-07-22`, `${year}-07-21`, ['2.02']),
        f('8-K', 'evento', `${year}-06-02`, `${year}-05-29`, ['5.07']),
        f('10-Q', 'trimestral', `${year}-04-30`, `${year}-03-31`),
        f('DEF 14A', 'junta', `${year}-04-17`, `${year}-05-29`),
        f('10-K', 'anual', `${year}-02-27`, `${year - 1}-12-31`),
        f('8-K', 'evento', `${year}-01-29`, `${year}-01-28`, ['2.02', '8.01']),
        f('10-K', 'anual', `${year - 1}-02-28`, `${year - 2}-12-31`),
      ];
  const filings = list.filter((x) => x.date <= today).sort((a, b) => (a.date > b.date ? -1 : 1));
  // Resultados de prueba: cuatro por año en los últimos 5 años (las extranjeras no los marcan en la SEC).
  const earnings = foreign ? [] : Array.from({ length: 6 }, (_, k) => year - 5 + k).flatMap((y) => [`${y}-01-28`, `${y}-04-28`, `${y}-07-22`, `${y}-10-21`]).filter((d) => d <= today);
  return fresh(
    {
      symbol,
      cik: fin.cik,
      company: { name: fin.name ?? symbol, industry: foreign ? 'Commercial Banks, NEC' : 'Metal Mining', fiscalYearEnd: '1231', website: null, exchanges: ['NYSE'] },
      filings,
      insiders: foreign ? { d90: 0, d365: 0, last: null } : { d90: 3, d365: 14, last: addDays(today, -12) },
      earnings,
    },
    now,
  );
}

/** Trimestres de prueba: los de cada año suman el año, y los del año en curso crecen 8 %. Solo los que ya cerraron. */
function mockQuarters(years: FinancialYear[], now: Date): FinancialPeriod[] {
  const WEIGHTS = [0.23, 0.24, 0.25, 0.28];
  const STARTS = ['01-01', '04-01', '07-01', '10-01'];
  const ENDS = ['03-31', '06-30', '09-30', '12-31'];
  const last = years.at(-1);
  if (!last) return [];
  const up = (v: number | null) => (v === null ? null : v * 1.08);
  const rows = [...years.slice(-3), { ...last, year: last.year + 1, revenue: up(last.revenue), operatingIncome: up(last.operatingIncome), netIncome: up(last.netIncome) }];
  const today = isoDate(now);
  const out: FinancialPeriod[] = [];
  for (const y of rows) {
    for (let q = 0; q < 4; q++) {
      const end = `${y.year}-${ENDS[q]}`;
      if (end >= today) continue;
      const part = (v: number | null) => (v === null ? null : Math.round(v * WEIGHTS[q]!));
      out.push({ start: `${y.year}-${STARTS[q]}`, end, revenue: part(y.revenue), operatingIncome: part(y.operatingIncome), netIncome: part(y.netIncome) });
    }
  }
  return out.slice(-SEC_QUARTERS);
}

/** Cripto de prueba (sin CoinGecko): un año de precios inventados de cada moneda. */
export function mockCrypto(now: Date): CryptoReply {
  const coins: Record<string, CryptoSeries> = {};
  // El último precio, parecido al real (la serie inventada sube mucho en 5 años): se escala todo el año a ese valor.
  const list = [
    ['bitcoin', 'BTC', 'Bitcoin', 71_000],
    ['ethereum', 'ETH', 'Ethereum', 2_650],
    ['solana', 'SOL', 'Solana', 165],
    ['ripple', 'XRP', 'XRP', 0.62],
  ] as const;
  for (const [id, symbol, name, target] of list) {
    const raw = mockPoints(`CG:${id}`, now).slice(-366);
    const k = target / raw.at(-1)![1];
    const points = raw.map(([d, v]) => [d, Number((v * k).toPrecision(6))] as [string, number]);
    const [a, b] = [points.at(-2)?.[1], points.at(-1)?.[1]];
    const change24h = a && b ? Math.round((b / a - 1) * 1e4) / 1e4 : null;
    coins[id] = { points, summary: summarize(points), symbol, name, change24h, marketCap: null, updated: now.toISOString() };
  }
  return { enabled: true, ...fresh({ coins }, now) };
}

/** Posición de los fondos de prueba (sin la CFTC): un año de semanas inventadas, en rangos parecidos a los de nov 2026. */
export function mockCot(now: Date): Fresh<CotData> {
  // El martes del último informe que ya salió: sale el viernes, así que es el martes de por lo menos tres días antes.
  const t = new Date(now.getTime() - 3 * 86_400_000);
  const tuesday = addDays(isoDate(t), -((t.getUTCDay() + 5) % 7));
  // Por mercado: neto mínimo y máximo (fracción de los contratos abiertos), contratos abiertos y la forma de la onda.
  const shapes: Record<string, [number, number, number, number]> = {
    copper: [0.1, 0.29, 330_000, 1.4],
    gold: [0.2, 0.35, 400_000, 0.6],
    silver: [0.03, 0.17, 115_000, 2.3],
    oil: [-0.02, 0.06, 1_900_000, 3.1],
  };
  const rows: CotRow[] = [];
  for (const m of COT_MARKETS) {
    const [lo, hi, oi, phase] = shapes[m.key]!;
    for (let i = 0; i < 53; i++) {
      const wave = 0.5 + 0.35 * Math.sin(phase + i / 6) + 0.15 * Math.sin(phase * 3 + i / 1.7);
      const net = Math.round(oi * (lo + (hi - lo) * wave));
      const short = Math.round(oi * 0.1);
      rows.push({ date: addDays(tuesday, -7 * (52 - i)), code: m.code, openInterest: oi, long: short + net, short });
    }
  }
  return fresh(buildCot(rows), now);
}

/** «Lo que espera el mercado» de prueba (eventos inventados con las tres formas: sí o no, varias opciones y escalera). */
export function mockPolymarket(now: Date, pins: string[] = []): Fresh<PmData> {
  const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
  const ev = (slug: string, title: string, kind: PmEvent['kind'], outcomes: [string, number, number | null][], total: number, volume1wk: number, days: number): PmEvent => ({
    slug,
    title,
    end: inDays(days),
    volume: volume1wk * 9,
    volume1wk,
    kind,
    outcomes: outcomes.map(([label, p, d1]) => ({ label, p, d1 })),
    total,
    embed: kind === 'si-no' ? { market: slug } : { event: slug },
  });
  const bolsa = [
    ev('prueba-empresa-mas-grande', 'Prueba: Largest company end of December?', 'varias', [['NVIDIA', 0.81, 0.02], ['Apple', 0.1, -0.01], ['Microsoft', 0.06, 0], ['Alphabet', 0.02, null]], 28, 590_000, 57),
    ev('prueba-recortes-fed', 'Prueba: How many Fed rate cuts in 2026?', 'varias', [['3 (75 bps)', 0.62, 0.04], ['2 (50 bps)', 0.3, -0.03], ['4 (100 bps)', 0.06, 0]], 13, 410_000, 57),
    ev('prueba-sp500-fin-de-ano', 'Prueba: What will S&P 500 close at end of 2026?', 'escalera', [['↑ 7,000', 0.71, 0.05], ['↑ 7,250', 0.48, 0.03], ['↑ 7,500', 0.22, -0.02]], 11, 55_000, 57),
  ];
  const mundo = [
    ev('prueba-alto-el-fuego', 'Prueba: US-Iran ceasefire continues through December?', 'si-no', [['Sí', 0.87, -0.01]], 1, 6_400_000, 57),
    ev('prueba-francia-2027', 'Prueba: Next French Presidential Election', 'varias', [['Candidato A', 0.34, 0.01], ['Candidata B', 0.29, -0.02], ['Candidato C', 0.12, 0]], 40, 6_800_000, 166),
  ];
  const pinned = pins.map((slug) => ev(slug, `Fijado de prueba: ${slug}`, 'si-no', [['Sí', 0.42, 0.03]], 1, 120_000, 30));
  return fresh({ pinned, topics: [{ id: 'bolsa', label: 'Bolsa y empresas', events: bolsa }, { id: 'mundo', label: 'Política y mundo', events: mundo }], pins }, now);
}

/** «2026-11-04T17:02» en Lima, `hours` horas antes de `now`. */
function limaStamp(now: Date, hours: number): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(now.getTime() - hours * 3_600_000))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Hechos de importancia inventados, con la misma forma que los de la SMV (y el mismo filtro que lo guardado). */
export function mockSmv(now: Date, symbol?: string): SmvView {
  const rows: [string, string, string, number][] = [
    ['COMPAÑIA DE MINAS BUENAVENTURA S.A.A.', 'Distribución o aplicación de utilidades', 'Hecho de prueba: el directorio aprobó el pago de un dividendo a cuenta.', 5],
    ['CREDICORP LTD.', 'Otros hechos de importancia', 'Hecho de prueba: fecha de la conferencia de resultados del trimestre.', 20],
    ['CEMENTOS PACASMAYO S.A.A.', 'Otros hechos de importancia', 'Hecho de prueba: publicación del aviso de una oferta pública de adquisición.', 30],
    ['ALICORP S.A.A.', 'Cambios en el directorio y gerencia general y/o sus órganos equivalentes', 'Hecho de prueba: designación de un nuevo gerente de finanzas.', 44],
    ['SERVICIO DE AGUA POTABLE Y ALCANTARILLADO - SEDAPAL', 'Informes de clasificación de riesgo', 'Hecho de prueba: informe de clasificación de riesgo de sus bonos.', 60],
    ['SOUTHERN COPPER CORPORATION', 'Información financiera y memoria anual', '', 70],
    ['BANCO BBVA PERU', 'Emisiones de valores por oferta pública o privada', 'Hecho de prueba: emisión de bonos corporativos en soles.', 90],
    ['COMPAÑIA DE MINAS BUENAVENTURA S.A.A.', 'Convocatoria a juntas de accionistas, junta de acreedores o asamblea de obligacionistas, y acuerdos adoptados', 'Hecho de prueba: convocatoria a junta de accionistas.', 400],
  ];
  const items = rows.map(([empresa, tipo, texto, hours], i) => ({ id: `prueba-${i}`, empresa, tipo, at: limaStamp(now, hours), texto, sector: '' }));
  return shapeSmv({ fetchedAt: now.toISOString(), data: { items, through: isoDate(now, 'America/Lima') } }, now, symbol);
}

/** Termómetro de prueba: con los 5 años inventados del SPY. */
export function mockThermometer(now: Date): Fresh<Thermometer | null> {
  return fresh(computeThermometer(mockPoints(THERMO_SYMBOL, now)), now);
}

export function mockQuotes(symbols: string[], now: Date): Fresh<QuotesData> & { market: { open: boolean } } {
  const quotes: Quote[] = symbols.map((symbol) => {
    const pts = walk(symbol, now);
    const meta = info(symbol);
    const prev = pts.at(-1)!.close;
    const price = Number((prev * (1 + (rng(seedOf(symbol + isoDate(now)))() - 0.5) * meta.vol * 2)).toPrecision(6));
    const closes = pts.slice(-252).map((p) => p.close);
    return {
      symbol,
      name: meta.name,
      exchange: meta.exchange,
      currency: meta.currency,
      price,
      prevClose: prev,
      change: price - prev,
      changePct: (price / prev - 1) * 100,
      asOf: new Date(now.getTime() - 60_000).toISOString(),
      isMarketOpen: true,
      low52: Math.min(...closes),
      high52: Math.max(...closes),
    };
  });
  const fetched = Object.fromEntries(symbols.map((s) => [s, now.toISOString()]));
  return { ...fresh({ quotes, errors: {}, symbols, fetched }, now), market: { open: usMarketOpen(now) } };
}

export function mockHistory(symbol: string, now: Date, range: Range = DEFAULT_RANGE): HistoryResult {
  const pts = walk(symbol, now);
  const points = pts.map((p) => [p.date, p.close] as [string, number]);
  const bars = pts.map((p): Bar => [p.open ?? null, p.high ?? null, p.low ?? null, p.volume ?? null]);
  return shapeHistory(fresh({ symbol, points, bars }, now), range, isoDate(now));
}

export function mockCompare(symbols: string[], now: Date, range: Range = DEFAULT_RANGE): CompareResult {
  const data = shapeCompare(
    symbols.map((symbol) => ({ symbol, points: mockPoints(symbol, now) })),
    range,
    isoDate(now),
  );
  return { ...data, fetchedAt: now.toISOString(), stale: false, notes: ['Datos de prueba'], errors: {} };
}

export function mockPeru(now: Date): Fresh<PeruData> {
  const fx = walk('USD/PEN', now)
    .slice(-30)
    .map((p) => ({ date: p.date, buy: p.close, sell: Number((p.close + 0.002).toFixed(4)) }));
  const today = isoDate(now);
  const inflation = Array.from({ length: 13 }, (_, i) => ({
    date: `${addDays(today, -31 * (13 - i)).slice(0, 7)}-01`,
    value: Number((2 + Math.sin(i / 2)).toFixed(2)),
  }));
  const policyRates = Array.from({ length: 40 }, (_, i) => ({ date: addDays(today, i - 40), value: 4.5 }));
  const expectations = inflation.map((p, i) => ({ date: p.date, inflation: Number((2.6 + Math.sin(i / 3) * 0.3).toFixed(2)), gdp: Number((3 + Math.cos(i / 4) * 0.2).toFixed(2)), fx: Number((3.45 + Math.sin(i / 5) * 0.05).toFixed(3)) }));
  return fresh({ fx, policyRate: { date: addDays(today, -1), value: 4.5 }, policyRates, inflation, expectations }, now);
}

/** Empresas del buscador de prueba (con sus tickers y CIK de la SEC). */
const MOCK_SEARCH: SecMatch[] = [
  { symbol: 'AAPL', name: 'Apple Inc.', cik: 320193 },
  { symbol: 'APLE', name: 'Apple Hospitality REIT, Inc.', cik: 1418121 },
  { symbol: 'NVDA', name: 'NVIDIA CORP', cik: 1045810 },
  { symbol: 'MSFT', name: 'MICROSOFT CORP', cik: 789019 },
  { symbol: 'AMZN', name: 'AMAZON COM INC', cik: 1018724 },
  { symbol: 'TSLA', name: 'Tesla, Inc.', cik: 1318605 },
  { symbol: 'KO', name: 'COCA COLA CO', cik: 21344 },
  { symbol: 'BRK.B', name: 'BERKSHIRE HATHAWAY INC', cik: 1067983 },
  { symbol: 'BRK.A', name: 'BERKSHIRE HATHAWAY INC', cik: 1067983 },
  { symbol: 'BAP', name: 'CREDICORP LTD', cik: 1001290 },
  { symbol: 'BVN', name: 'BUENAVENTURA MINING CO INC', cik: 1013131 },
  { symbol: 'SCCO', name: 'SOUTHERN COPPER CORP', cik: 1001838 },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF TRUST', cik: 884394 },
  { symbol: 'MELI', name: 'MERCADOLIBRE INC', cik: 1099590 },
  { symbol: 'JPM', name: 'JPMORGAN CHASE & CO', cik: 19617 },
  { symbol: 'V', name: 'VISA INC.', cik: 1403161 },
  { symbol: 'GOOG', name: 'Alphabet Inc.', cik: 1652044 },
];

/** Sugerencias de prueba: por el comienzo del símbolo o de alguna palabra del nombre. */
export function mockSearch(q: string): SecMatch[] {
  const t = q.trim().toLowerCase();
  if (!t || t.includes('/')) return [];
  return MOCK_SEARCH.filter((m) => m.symbol.toLowerCase().startsWith(t) || m.name.toLowerCase().startsWith(t) || m.name.toLowerCase().split(/[\s,.]+/).some((w) => w.startsWith(t))).slice(0, 8);
}

/** Finnhub de prueba para el buscador del dueño: el mismo precio que la lista de prueba; las ZZ… no existen (responde ceros). */
export const fakeFinnhub: typeof fetch = async (input) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const symbol = url.searchParams.get('symbol') ?? '';
  const isQuote = url.pathname.endsWith('/quote');
  let body: unknown;
  if (symbol.startsWith('ZZ')) body = isQuote ? { c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 } : {};
  else if (isQuote) {
    const q = mockQuotes([symbol], new Date()).data.quotes[0]!;
    body = { c: q.price, d: q.change, dp: q.changePct, h: q.price, l: q.price, o: q.prevClose, pc: q.prevClose, t: Math.floor(Date.now() / 1000) };
  } else body = MOCK_ETFS.has(symbol) ? {} : { name: info(symbol).name, exchange: 'NASDAQ NMS - GLOBAL MARKET', currency: 'USD', country: 'US' };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
};

/** Precio de prueba de una acción buscada; las que empiezan con ZZ no existen (para ver el error). */
export function mockLookupQuote(symbol: string, now: Date): QuoteBatch {
  if (symbol.startsWith('ZZ')) return { quotes: [], errors: { [symbol]: `**symbol** not found: ${symbol}` } };
  return { quotes: mockQuotes([symbol], now).data.quotes, errors: {} };
}

/** Titulares de prueba (no son noticias reales; los enlaces van a example.com). */
export function mockNews(now: Date): Fresh<NewsData> {
  const groups: [NewsGroup, string][] = [['latam', 'Gestión'], ['eeuu', 'WSJ'], ['global', 'Bloomberg'], ['latam', 'Bloomberg Línea'], ['eeuu', 'CNBC']];
  const items: NewsItem[] = Array.from({ length: 14 }, (_, i) => {
    const [group, source] = groups[i % groups.length]!;
    return {
      title: `Titular de prueba ${i + 1}: así se movieron los mercados en la sesión de hoy`,
      url: `https://example.com/noticia-${i + 1}`,
      source,
      group,
      publishedAt: new Date(now.getTime() - (i * 47 + 5) * 60_000).toISOString(),
      summary: 'Resumen de prueba de la noticia.',
    };
  });
  return fresh({ items, errors: {} }, now);
}

/** Resúmenes del día de prueba (texto inventado para ver la tarjeta; los enlaces son los de `mockNews`). */
export function mockSummary(now: Date): SummaryStore {
  const today = isoDate(now, 'America/Lima');
  const news = mockNews(now).data.items;
  const src = (i: number) => ({ title: news[i]!.title, url: news[i]!.url, source: news[i]!.source });
  return {
    items: [
      {
        date: today,
        title: 'Ejemplo: el cobre sube por la demanda china y Wall Street espera a la Fed',
        text:
          'Resumen de prueba para ver la tarjeta. El cobre subió tras datos de la industria china y en Wall Street los índices ' +
          'cerraron mixtos. Hoy a la 1:00 p. m. la Fed anuncia su decisión de tasas.',
        sources: [src(0), src(1), src(2)],
        publishedAt: new Date(`${today}T12:03:00Z`).toISOString(),
      },
      {
        date: addDays(today, -1),
        title: 'Ejemplo: Wall Street cierra en alza y el oro retrocede',
        text:
          'Resumen de prueba del día anterior. Los índices de Nueva York cerraron con ganancias y en Lima la sesión fue tranquila.',
        sources: [src(4), src(5)],
        publishedAt: new Date(`${addDays(today, -1)}T12:02:00Z`).toISOString(),
      },
    ],
  };
}

export function mockSymbolNews(symbol: string, now: Date): NewsItem[] {
  return Array.from({ length: 4 }, (_, i) => ({
    title: `${info(symbol).name}: titular de prueba ${i + 1}`,
    url: `https://example.com/${encodeURIComponent(symbol)}-${i + 1}`,
    source: i % 2 ? 'Google News' : 'Yahoo Finance',
    group: null,
    publishedAt: new Date(now.getTime() - (i * 190 + 30) * 60_000).toISOString(),
    summary: null,
  }));
}

/** Precios de prueba para la cartera simulada (sin KV ni APIs). */
export function mockPriceSource(symbols: string[], now: Date): PriceSource {
  const q = mockQuotes(symbols, now).data;
  return {
    quotes: async () => q,
    closes: async (symbol) => mockPoints(symbol, now),
    usdPen: async (quotes) => {
      const live = quotes?.quotes.find((x) => x.symbol === 'USD/PEN')?.price;
      return { rate: live ?? 3.7, source: live ? 'USD/PEN de tu lista' : 'tipo de cambio de prueba' };
    },
  };
}

export function mockPeruMarkets(now: Date): Fresh<PeruMarkets> {
  const series = (symbol: string): MarketSeries => {
    const points = mockPoints(symbol, now).slice(-280);
    return { points, summary: summarize(points) };
  };
  const usd = new Map(mockPoints('BCRP:BONO10USD', now));
  const spread = mockPoints('BCRP:UST10', now)
    .slice(-280)
    .filter(([d]) => usd.has(d))
    .map(([d, ust]) => [d, Math.round((usd.get(d)! - ust) * 1000) / 10] as [string, number]);
  return fresh(
    {
      copper: series('BCRP:COBRE'),
      gold: series('BCRP:ORO'),
      reserves: series('BCRP:RIN'),
      bvl: series('BCRP:BVL'),
      bond10pen: series('BCRP:BONO10PEN'),
      bond10usd: series('BCRP:BONO10USD'),
      spread10: { points: spread, summary: summarize(spread) },
      silver: series('BCRP:PLATA'),
      zinc: series('BCRP:ZINC'),
      oil: series('BCRP:PETROLEO'),
    },
    now,
  );
}

export function mockUsa(now: Date): Fresh<UsaData> {
  const today = isoDate(now);
  const treasury10y = walk('UST10', now)
    .slice(-60)
    .map((p) => ({ date: p.date, value: Number((3.5 + (p.close - 50) / 40).toFixed(2)) }));
  const cpiYoY = Array.from({ length: 13 }, (_, i) => ({
    date: `${addDays(today, -31 * (14 - i)).slice(0, 7)}-01`,
    value: Number((2.5 + Math.cos(i / 3) * 0.5).toFixed(2)),
  }));
  const fedTarget = Array.from({ length: 40 }, (_, i) => ({ date: addDays(today, i - 40), lower: 3.75, upper: 4 }));
  return fresh({ treasury10y, fedFunds: { date: addDays(today, -1), value: 4 }, cpiYoY, fedTarget }, now);
}

/** ETF conocidos: no presentan resultados (en la API real simplemente no traen fechas). */
const MOCK_ETFS = new Set(['SPY', 'VOO', 'IVV', 'VTI', 'QQQ', 'IWM', 'EEM', 'EPU', 'GLD']);

/** Resultados de prueba (no son fechas reales): el primero ya presentó hace unos días; el segundo presenta en 2 días; los demás, después. */
export function mockCompanyCalendar(list: string[], now: Date, today: string): CompanyCalendar {
  const symbols = list.filter((s) => !s.includes('/') && !MOCK_ETFS.has(s));
  // Trimestre ya cerrado: en octubre se presenta el 3T; en enero, el 4T del año anterior.
  const y = Number(today.slice(0, 4));
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const period = { year: q === 0 ? y - 1 : y, quarter: q === 0 ? 4 : q };
  const hours = ['amc', 'bmo', 'dmh'] as const;
  const releases: EarningsRelease[] = symbols.map((symbol, i) => {
    const rand = rng(seedOf(`resultados${symbol}`));
    const eps = Number((0.5 + rand() * 4).toFixed(2));
    const revenue = Math.round((0.5 + rand() * 3) * 1e9);
    const done = i === 0;
    return {
      symbol,
      date: addDays(today, done ? -6 : 2 + (i - 1) * 9),
      hour: hours[i % hours.length]!,
      ...period,
      epsEstimate: eps,
      epsActual: done ? Number((eps * 1.08).toFixed(2)) : null,
      revenueEstimate: revenue,
      revenueActual: done ? Math.round(revenue * 1.03) : null,
    };
  });
  releases.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return shapeCompanies(fresh({ releases, errors: {}, from: addDays(today, -30), to: addDays(today, EARNINGS_AHEAD_DAYS) }, now), today);
}

/** Datos de empresa de prueba (inventados): múltiplos, analistas, sorpresas del BPA y comparables. */
export function mockCompany(symbol: string, now: Date): CompanyResult {
  if (symbol.includes('/')) return { enabled: true, applicable: false, note: 'Las divisas y las criptomonedas no tienen datos de empresa.' };
  const etf = MOCK_ETFS.has(symbol);
  const rand = rng(seedOf(`empresa${symbol}`));
  const between = (lo: number, hi: number, dec = 2) => Number((lo + rand() * (hi - lo)).toFixed(dec));
  const today = isoDate(now);
  const pts = walk(symbol, now).slice(-252).map((p) => p.close);
  const months = [0, 1, 2, 3].map((i) => `${addDays(today, -31 * i).slice(0, 7)}-01`);
  // Los últimos 4 trimestres ya cerrados, del más nuevo al más viejo.
  let year = Number(today.slice(0, 4));
  let quarter = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const surprises = [0, 1, 2, 3].map(() => {
    if (quarter === 0) {
      quarter = 4;
      year -= 1;
    }
    const estimate = between(1, 5);
    const actual = Number((estimate * between(0.9, 1.15, 3)).toFixed(2));
    const period = `${year}-${String(quarter * 3).padStart(2, '0')}-${quarter === 1 || quarter === 4 ? 31 : 30}`;
    const item = { period, year, quarter, actual, estimate, surprisePct: Number(((actual / estimate - 1) * 100).toFixed(2)) };
    quarter -= 1;
    return item;
  });
  return {
    enabled: true,
    applicable: true,
    ...fresh(
      {
        symbol,
        profile: etf
          ? null
          : { name: info(symbol).name, country: symbol === 'SCCO' ? 'US' : 'PE', currency: 'USD', exchange: 'NEW YORK STOCK EXCHANGE, INC.', industry: symbol === 'BAP' ? 'Banking' : 'Metals & Mining', ipo: '1995-10-25', weburl: 'https://example.com/', marketCap: between(2000, 90000, 0), sharesOutstanding: between(70, 800, 1) },
        metrics: etf
          ? null
          : {
              pe: between(8, 30, 1),
              pb: between(1, 6, 2),
              ps: between(1, 8, 2),
              beta: between(0.6, 1.6),
              dividendYield: between(0, 6),
              eps: between(1, 25),
              netMargin: between(5, 40, 1),
              operatingMargin: between(10, 50, 1),
              roe: between(5, 30, 1),
              revenueGrowth: between(-10, 25, 1),
              epsGrowth: between(-20, 40, 1),
              high52: Math.max(...pts),
              high52Date: addDays(today, -120),
              low52: Math.min(...pts),
              low52Date: addDays(today, -260),
              return26w: between(-20, 40, 1),
              return52w: between(-30, 80, 1),
            },
        recommendations: etf ? [] : months.map((period) => ({ period, strongBuy: between(2, 6, 0), buy: between(3, 9, 0), hold: between(1, 6, 0), sell: between(0, 2, 0), strongSell: 0 })),
        surprises: etf ? [] : surprises,
        peers: etf ? [] : ['FCX', 'TECK', 'RIO', 'BHP'].filter((s) => s !== symbol),
        errors: {},
      },
      now,
    ),
  };
}

/** Lista diaria de prueba: los cierres salen de las mismas caminatas aleatorias. */
export async function mockEodView(kv: KVNamespace, now: Date): Promise<EodView> {
  const main = await getWatchlist(kv);
  const symbols = (await getEodList(kv)).filter((s) => !main.includes(s));
  const today = isoDate(now);
  const rows: Record<string, EodRow> = {};
  for (const symbol of symbols) {
    const name = BASE[symbol]?.name ?? null;
    const row = summarizeHistory({ symbol, points: mockPoints(symbol, now) }, name, today, now.toISOString(), today);
    if (row) rows[symbol] = row;
  }
  return shapeEod(symbols, { rows });
}

/**
 * Pronósticos de prueba: tres jugadores inventados (Ana, Beto y Caro) que ya pronosticaron todo lo abierto, y los
 * resultados que saldrían de los datos de prueba de Perú y EE. UU.
 */
export function mockForecastExtras(now: Date): { extra: { entries: Entry[]; aliases: Record<string, string> }; results: Results } {
  const aliases: Record<string, string> = { 'demo-ana': 'Ana', 'demo-beto': 'Beto', 'demo-caro': 'Caro' };
  const pe = mockPeru(now).data;
  const us = mockUsa(now).data;
  const center = { inei: pe.inflation.at(-1)?.value ?? 2, bls: us.cpiYoY.at(-1)?.value ?? 2.5, dolar: pe.fx.at(-1)?.sell ?? 3.7 };
  const entries: Entry[] = [];
  for (const q of questionsAt(now)) {
    for (const pid of Object.keys(aliases)) {
      const rand = rng(seedOf(`${pid}${q.id}`));
      let value: ForecastValue;
      if (q.type === 'choice') value = CHOICES[Math.min(2, Math.floor(rand() * 3))]!;
      else {
        const c = center[q.kind as 'inei' | 'bls' | 'dolar'];
        const spread = q.kind === 'dolar' ? 0.04 : 0.4;
        const dec = q.kind === 'dolar' ? 3 : q.kind === 'bls' ? 1 : 2;
        value = Number((c + (rand() - 0.5) * spread).toFixed(dec));
      }
      entries.push({ qid: q.id, pid, value, at: now.toISOString() });
    }
  }
  const data = { policyRates: pe.policyRates, inflationLima: pe.inflation, fx: pe.fx, fedTarget: us.fedTarget, cpiYoY: us.cpiYoY };
  const results: Results = {};
  for (const q of questionsAt(now)) {
    const value = readyToResolve(q, now) ? resolve(q, data, now) : null;
    if (value !== null) results[q.id] = { value, at: now.toISOString() };
  }
  return { extra: { entries, aliases }, results };
}

/**
 * Los otros juegos de prueba (hoja «Juego»), una sola vez: números de 2/3 del promedio de la semana pasada y de esta,
 * respuestas al gráfico de los últimos días (Caro con racha) y carteras de la liga desde hace 20 días.
 */
export async function seedDemoMinigames(store: GameStorage, minis: Minijuegos, now: Date, input: GamesInput): Promise<void> {
  if (await store.get('demo-minis')) return;
  await store.put('demo-minis', true);
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const ana: Who = { pid: 'demo-ana', alias: 'Ana', owner: false };
  const beto: Who = { pid: 'demo-beto', alias: 'Beto', owner: false };
  const caro: Who = { pid: 'demo-caro', alias: 'Caro', owner: false };

  for (const [who, value] of [[ana, 22], [beto, 35], [caro, 15]] as const) await minis.pick(who, { value }, ago(7), input);
  for (const [who, value] of [[ana, 20], [beto, 28]] as const) await minis.pick(who, { value }, now, input);

  // Gráfico: el de cada día se arma al verlo; después se lee cuál era para responder.
  for (const days of [3, 2, 1]) {
    const when = ago(days);
    await minis.view(caro, when, input);
    const p = await store.get<{ answer: string; options: string[] }>(`gd:${isoDate(when, 'America/Lima')}`);
    if (!p) continue;
    await minis.answer(caro, { option: p.answer }, when, input);
    if (days === 1) {
      await minis.answer(ana, { option: p.answer }, when, input);
      await minis.answer(beto, { option: p.options.find((o) => o !== p.answer) }, when, input);
    }
  }

  // Liga de acciones: cada uno conecta una clave de prueba y compra hace 12 días; después, los cierres de cada día.
  const compras: [Who, string, number][] = [
    [ana, 'NVDA', 4000],
    [ana, 'SPY', 3000],
    [beto, 'BAP', 5000],
    [beto, 'SCCO', 3000],
    [caro, 'GLD', 6000],
    [caro, 'EPU', 2000],
  ];
  for (const who of [ana, beto, caro]) await minis.league(who, { action: 'conectar', key: `demo0${who.pid.slice(5)}0clave0de0prueba` }, ago(12), input);
  for (const [who, symbol, usd] of compras) await minis.league(who, { action: 'comprar', symbol, usd }, ago(12), input);
  for (let days = 12; days >= 0; days--) {
    if (days === 3) await minis.league(beto, { action: 'vender', symbol: 'SCCO' }, ago(3), input);
    // Las 22:00 UTC: después del cierre de Nueva York.
    const close = new Date(`${isoDate(ago(days))}T22:00:00Z`);
    if (close < now) await minis.tick(close, true);
  }
}

/**
 * Twelve Data de mentira para la liga de acciones en desarrollo local: responde /quote y /time_series de cualquier
 * símbolo con precios inventados (ondas suaves, distintas por símbolo, siempre las mismas para la misma fecha).
 */
export const fakeTwelve: typeof fetch = async (input) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const symbols = (url.searchParams.get('symbol') ?? '').split(',').filter(Boolean);
  const interval = url.searchParams.get('interval') ?? '1day';
  if (url.pathname === '/time_series' && interval !== '1day') return fakeIntraday(symbols[0] ?? 'X', interval, Number(url.searchParams.get('outputsize') ?? 30));
  const priceOn = (symbol: string, date: string) => {
    const seed = seedOf(symbol);
    const day = Date.parse(`${date}T00:00:00Z`) / 86_400_000;
    const base = 20 + (seed % 480);
    return Number((base * (1 + 0.12 * Math.sin(day / 9 + (seed % 7)) + 0.03 * Math.sin(day / 2.3 + (seed % 5)))).toFixed(2));
  };
  const sessions: string[] = [];
  for (let d = isoDate(new Date()); sessions.length < Number(url.searchParams.get('outputsize') ?? 10); d = addDays(d, -1)) {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) sessions.push(d);
  }
  const one = (symbol: string) =>
    url.pathname === '/quote'
      ? { symbol, name: `${symbol} (prueba)`, exchange: 'NASDAQ', currency: 'USD', close: String(priceOn(symbol, sessions[0]!)), is_market_open: false }
      : { meta: { symbol }, status: 'ok', values: sessions.map((d) => ({ datetime: d, close: String(priceOn(symbol, d)) })) };
  const body = symbols.length === 1 ? one(symbols[0]!) : Object.fromEntries(symbols.map((s) => [s, one(s)]));
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
};

/** Curva de prueba: hoy con forma de «U», hace un mes parecida y hace un año invertida. */
export function mockCurve(now: Date): Fresh<CurveData> {
  const today = isoDate(now);
  const tenors = ['1M', '3M', '6M', '1A', '2A', '3A', '5A', '7A', '10A', '20A', '30A'];
  const hoy = [4.31, 4.22, 4.1, 3.92, 3.74, 3.69, 3.76, 3.92, 4.15, 4.58, 4.66];
  const year = [5.42, 5.45, 5.38, 5.1, 4.82, 4.6, 4.42, 4.4, 4.38, 4.62, 4.5];
  const spread10y2y = Array.from({ length: 250 }, (_, i) => [addDays(today, i - 365), Number((-0.4 + i * 0.0035 + Math.sin(i / 9) * 0.05).toFixed(2))] as [string, number]);
  return fresh(
    {
      tenors,
      curves: [
        { label: 'Hoy', date: addDays(today, -1), values: hoy },
        { label: 'Hace 1 mes', date: addDays(today, -31), values: hoy.map((v, i) => Number((v + 0.12 - i * 0.01).toFixed(2))) },
        { label: 'Hace 1 año', date: addDays(today, -366), values: year },
      ],
      spread10y2y,
    },
    now,
  );
}

/** Notas por factores de prueba: la empresa de prueba frente a comparables de prueba. */
export function mockFactors(symbol: string, now: Date): FactorsResult {
  const own = mockCompany(symbol, now);
  if (!own.enabled || !own.applicable) return own;
  if (!own.data.metrics) return { enabled: true, applicable: false, note: 'Finnhub no tiene indicadores o comparables de esta empresa (pasa con los ETF).' };
  const peers = ['FCX', 'TECK', 'RIO', 'BHP', 'VALE'].filter((p) => p !== symbol);
  const metrics = peers.map((p) => {
    const r = mockCompany(p, now);
    return r.enabled && r.applicable ? r.data.metrics : null;
  });
  return { enabled: true, applicable: true, ...fresh({ symbol, peers, factors: gradeFactors(own.data.metrics, metrics) }, now) };
}
/** Resultados anuales de prueba (inventados): 12 años con altibajos, un año con pérdidas y, para BAP, como banco en soles. */
export function mockFinancials(symbol: string, now: Date): Fresh<FinancialsData> {
  if (MOCK_ETFS.has(symbol)) return fresh({ symbol, cik: null, name: null, standard: null, currency: null, years: [], shares: [], foreign: false, adrRatio: 1, quarters: [], ttm: null, ttmPrev: null }, now);
  const rand = rng(seedOf(`sec${symbol}`));
  const bank = symbol === 'BAP';
  const lastYear = Number(isoDate(now).slice(0, 4)) - 1;
  let revenue = 2e9 + rand() * 8e9;
  const years = Array.from({ length: SEC_YEARS }, (_, k) => {
    const year = lastYear - SEC_YEARS + 1 + k;
    revenue *= 0.92 + rand() * 0.25;
    const margin = k === 4 ? -0.06 : 0.06 + rand() * 0.24;
    return {
      year,
      end: `${year}-12-31`,
      revenue: bank ? null : Math.round(revenue),
      operatingIncome: bank ? null : Math.round(revenue * (margin + 0.08)),
      netIncome: Math.round(revenue * margin),
    };
  });
  // Acciones de prueba: las que darían un P/S de 1,5 a 4 con el último precio inventado (y un poco menos cada año).
  const price = walk(symbol, now).at(-1)!.close;
  const ps = 1.5 + rand() * 2.5;
  const lastRevenue = years.at(-1)!.revenue ?? 5e9;
  const sharesNow = Math.round((ps * lastRevenue) / price);
  const shares = years.slice(-6).map((y, i, all) => ({ date: y.end, value: Math.round(sharesNow * (1 + 0.01 * (all.length - 1 - i))) }));
  // Como las de verdad: las que presentan 20-F (el banco de prueba) no tienen trimestres.
  const quarters = bank ? [] : mockQuarters(years, now);
  return fresh(
    {
      symbol,
      cik: 1_000_000 + Math.floor(rand() * 900_000),
      name: info(symbol).name,
      standard: bank ? 'ifrs-full' : 'us-gaap',
      currency: bank ? 'PEN' : 'USD',
      years,
      shares,
      foreign: bank,
      adrRatio: 1,
      quarters,
      ttm: sumQuarters(quarters.slice(-4)),
      ttmPrev: sumQuarters(quarters.slice(-8, -4)),
    },
    now,
  );
}

// ---------- dentro del día (rangos 1D y 5D) ----------

const STEP_MIN: Record<string, number> = { '5min': 5, '15min': 15, '30min': 30, '1h': 60 };

/** Las velas de una rueda de prueba, de 9:30 a 16:00 de Nueva York (invierno: UTC−5): van de `from` a `to` con ruido. */
function sessionBars(symbol: string, day: string, from: number, to: number, stepMin: number): IntradayBar[] {
  const rand = rng(seedOf(`${symbol}:${day}:${stepMin}`));
  const n = Math.ceil(390 / stepMin);
  const out: IntradayBar[] = [];
  let prev = from;
  for (let i = 0; i < n; i++) {
    const k = (i + 1) / n;
    const drift = from + (to - from) * k;
    const close = i === n - 1 ? to : Number((drift * (1 + (rand() - 0.5) * 0.008 * (1 - k * 0.5))).toPrecision(6));
    const hi = Math.max(prev, close) * (1 + rand() * 0.0015);
    const lo = Math.min(prev, close) * (1 - rand() * 0.0015);
    const t = new Date(Date.parse(`${day}T14:30:00Z`) + i * stepMin * 60_000).toISOString();
    // Más volumen al abrir y al cerrar.
    const volume = Math.round((MOCK_VOLUME[symbol] ?? 1_000_000) / n * (0.6 + 1.6 * Math.abs(2 * k - 1)) * (0.7 + rand() * 0.6));
    out.push({ t, day, open: Number(prev.toPrecision(6)), high: Number(hi.toPrecision(6)), low: Number(lo.toPrecision(6)), close, volume });
    prev = close;
  }
  return out;
}

/** Velas de prueba para la ficha del dueño: las últimas ruedas de `walk` y la de hoy, que termina en el precio de la lista. */
export function mockIntraday(symbol: string, now: Date, range: IntradayRange): Fresh<IntradayData> {
  const equity = !symbol.includes('/');
  const stepName = equity ? (range === '1D' ? '5min' : '30min') : range === '1D' ? '15min' : '1h';
  const step = STEP_MIN[stepName]!;
  const daily = walk(symbol, now).slice(-6);
  const today = mockQuotes([symbol], now).data.quotes[0]!.price;
  const closes = [...daily.map((p) => p.close), today];
  const days = [...daily.map((p) => p.date), isoDate(now)];
  let bars: IntradayBar[] = [];
  for (let i = 1; i < days.length; i++) bars.push(...sessionBars(symbol, days[i]!, closes[i - 1]!, closes[i]!, step));
  if (!equity) {
    // Sin rueda: las últimas velas hasta ahora, una tras otra.
    const n = range === '1D' ? 96 : 120;
    const end = Math.floor(now.getTime() / (step * 60_000)) * step * 60_000;
    bars = bars.slice(-n).map((b, i, all) => ({ ...b, t: new Date(end - (all.length - 1 - i) * step * 60_000).toISOString(), volume: symbol.endsWith('/PEN') ? null : b.volume }));
  }
  return fresh(shapeIntraday(symbol, range, stepName, bars, now.toISOString()), now);
}

/** Lo que respondería Twelve Data a un pedido de velas dentro del día (para la vista de un amigo y las pruebas). */
function fakeIntraday(symbol: string, interval: string, outputsize: number): Response {
  const step = STEP_MIN[interval] ?? 5;
  const seed = seedOf(symbol);
  const base = 20 + (seed % 480);
  const bars: IntradayBar[] = [];
  let prev = base;
  for (let d = addDays(isoDate(new Date()), -9); d <= isoDate(new Date()); d = addDays(d, 1)) {
    const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const to = Number((base * (1 + 0.04 * Math.sin(Date.parse(`${d}T00:00:00Z`) / 86_400_000 + (seed % 7)))).toFixed(2));
    bars.push(...sessionBars(symbol, d, prev, to, step));
    prev = to;
  }
  // Como la API: de la más nueva a la más vieja, con la hora de la bolsa (Nueva York, UTC−5 en invierno).
  const values = bars
    .slice(-outputsize)
    .reverse()
    .map((b) => ({
      datetime: new Date(Date.parse(b.t) - 5 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ') + ':00',
      open: String(b.open),
      high: String(b.high),
      low: String(b.low),
      close: String(b.close),
      volume: String(b.volume),
    }));
  return new Response(JSON.stringify({ meta: { symbol, interval, exchange_timezone: 'America/New_York' }, status: 'ok', values }), { headers: { 'Content-Type': 'application/json' } });
}

/**
 * Práctica simulada de prueba: las velas salen de las mismas caminatas. Sin una cartera de base guardada usa una de
 * ejemplo que empezó hace unas 45 ruedas, para que la vista previa tenga compras, ventas y un marcador.
 */
export async function mockPracticaView(kv: KVNamespace, now: Date): Promise<string> {
  const saved = await readConfig(kv);
  const days = walk('VTI', now).map((p) => p.date);
  const cfg: PracticaConfig = saved ?? { start: days[days.length - 46]!, base: { VTI: 8, AAPL: 2, MSFT: 1 }, cash: 1.5 };
  const from = addDays(cfg.start, -PRACTICA_WARMUP_DAYS);
  const rows: Record<string, PracticaRow[]> = {};
  for (const s of practicaSymbols(cfg)) {
    rows[s] = walk(s, now)
      .filter((p) => p.date >= from)
      .map((p): PracticaRow => [p.date, p.open!, p.high!, p.low!, p.close]);
  }
  return JSON.stringify({ cfg, demo: !saved, target: days.at(-1), symbols: Object.keys(rows).length, pending: 0, total: 1, groups: [{ rows }] });
}
