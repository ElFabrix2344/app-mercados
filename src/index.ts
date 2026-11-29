import { roleFor, verifyAccess, type Role } from './auth/access';
import { isLocalDev, isMock, trimSecrets, type Env } from './env';
import { CALENDAR_UNTIL, EVENTS, sourcesFor, upcoming } from './lib/calendar';
import { isBirthday, nextBirthday, parseBirthday } from './lib/cumple';
import { claudeApi, claudeMock, iaModel } from './lib/claude';
import { ApiError, errorBody, errorResponse, escapeHtml, htmlPage, json, jsonText } from './lib/http';
import { NYSE_CALENDAR_UNTIL, usMarketOpen } from './lib/market-hours';
import { isoDate } from './lib/num';
import { signPayload } from './lib/signed';
import {
  mockCompany,
  mockCompanyCalendar,
  mockCompare,
  mockCot,
  mockCrypto,
  mockCurve,
  mockEodView,
  mockFactors,
  mockFilings,
  mockFinancials,
  mockForecastExtras,
  mockFundamentals,
  mockQuality,
  fakeFinnhub,
  mockHistory,
  mockIntraday,
  mockLookupQuote,
  mockNews,
  mockPeru,
  mockPeruMarkets,
  mockThermometer,
  mockPriceSource,
  mockPolymarket,
  mockPracticaView,
  mockQuotes,
  mockSearch,
  mockSmv,
  mockSummary,
  mockSymbolNews,
  mockUsa,
} from './mock';
import { cot } from './services/cot';
import { deleteConfig, practicaView, refreshPractica, saveConfig, validateConfig } from './services/practica';
import { crypto } from './services/crypto';
import { finnhubFirst, lookedUp, lookup, lookupStatus, searchQuery, suggest, twelveSource } from './services/lookup';
import { refreshSmv, smvView } from './services/smv';
import { pinEvent, polymarket, readPins, unpinEvent } from './services/polymarket';
import { slugFromUrl } from './lib/polymarket';
import { companyData } from './services/company';
import { readSummaries } from './services/summary';
import { portfolioXray, type ProfileOf } from './services/xray';
import { factorGrades } from './services/factors';
import { filings } from './services/filings';
import { explicarFicha, IA_LIMITS, iaVista, lecturaGuardada, leerReporte, preguntar, type IaDeps } from './services/ia';
import type { Fuentes } from './services/ia-datos';
import { financials } from './services/financials';
import { fundamentals } from './services/fundamentals';
import { quality } from './services/quality';
import { companyCalendar } from './services/earnings';
import { EOD_NEW_NOW, eodView, knownSymbols, refreshEod, validateEodList } from './services/eod';
import { forecastView, playerId, readAlias, resolveForecasts, setAlias, submitForecast, type Store } from './services/forecasts';
import type { Reply } from './game/juego';
import type { PanelRequest } from './game/panel';
import type { GamesView } from './game/minijuegos';
import { gamesInput } from './game/series';

// Los juegos de la hoja «Juego»: Durable Object (wrangler.jsonc → durable_objects).
export { JuegoDO } from './game/juego-do';
import { deleteStore, hapiMarket, readStore, saveStore } from './services/hapi';
import { marketNews, quoteName, symbolNews } from './services/news';
import { addPerson, emailList, peopleView, removePerson, syncPeople } from './services/people';
import { addTrade, deleteTrade, kvSource, readTrades, valuePortfolio } from './services/portfolio';
import {
  DAILY_CREDIT_CAP,
  DEFAULT_RANGE,
  MAX_SYMBOLS,
  RANGES,
  compare,
  compareSymbols,
  creditsUsed,
  curve,
  getWatchlist,
  history,
  intraday,
  isIntradayRange,
  isUsEquity,
  isRange,
  peru,
  peruMarkets,
  quotes,
  saveWatchlist,
  usa,
  validateWatchlist,
  SYMBOL_RE,
  type Deps,
  type PeruData,
  type Range,
  type Stored,
} from './services/market';
import { thermometer } from './services/thermometer';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' data:",
  "connect-src 'self'",
  // El widget oficial de Polymarket («Ver en vivo» en «Lo que espera el mercado»): se carga recién al tocarlo.
  'frame-src https://embed.polymarket.com',
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

export default {
  async fetch(req: Request, rawEnv: Env, ctx: ExecutionContext): Promise<Response> {
    const env = trimSecrets(rawEnv);
    const url = new URL(req.url);
    const local = isLocalDev(url, env);

    // En local no hay JWT: se entra como dueño, salvo DEV_ROLE=friend para probar la vista de amigos.
    let role: Role = env.DEV_ROLE === 'friend' ? 'friend' : 'owner';
    let email: string | null = local ? 'dev@localhost' : null;
    if (!local) {
      const auth = await verifyAccess(req, env);
      if (!auth.ok) {
        // Con un correo que no está en la lista, un enlace para salir de Access y entrar con otro.
        const other = auth.status === 403 ? '<p><a href="/cdn-cgi/access/logout">Salir y entrar con otro correo</a></p>' : '';
        return withSecurityHeaders(htmlPage('Acceso restringido', `<p>${escapeHtml(auth.reason)}</p>${other}`, auth.status));
      }
      role = roleFor(auth.email, env);
      email = auth.email;
    }

    let res: Response;
    try {
      res = (await route(req, env, url, role, email, ctx)) ?? (await env.ASSETS.fetch(req));
    } catch (e) {
      res = errorResponse(e);
    }
    return withSecurityHeaders(res);
  },

  // Tarea programada (triggers de wrangler.jsonc, cada 10 minutos): renueva la lista diaria después del cierre,
  // resuelve los pronósticos del grupo cuando sale el dato y valoriza las carteras de la liga de acciones (en el
  // Durable Object del juego, con la clave de cada uno). Casi siempre solo lee unos pocos registros.
  async scheduled(controller: ScheduledController, rawEnv: Env, ctx: ExecutionContext): Promise<void> {
    const env = trimSecrets(rawEnv);
    const deps: Deps = {
      kv: env.CACHE,
      now: new Date(controller.scheduledTime),
      twelveKey: env.TWELVE_DATA_API_KEY,
      fredKey: env.FRED_API_KEY,
      finnhubKey: env.FINNHUB_API_KEY,
    };
    ctx.waitUntil(
      Promise.allSettled([
        refreshEod(deps).then(async (r) => {
          if (Object.keys(r.errors).length) console.warn('Lista diaria:', JSON.stringify(r.errors));
          // La práctica simulada gasta del mismo cupo por minuto: trae sus cierres solo en las pasadas en que la lista
          // diaria no pidió nada.
          if (r.refreshed.length || Object.keys(r.errors).length) return;
          const p = await refreshPractica(deps);
          if (Object.keys(p.errors).length) console.warn('Práctica simulada:', JSON.stringify(p.errors));
        }),
        // Hechos de importancia de la SMV: cada 3 horas (la API tarda; el panel solo lee lo guardado).
        refreshSmv(deps),
        resolveForecasts(deps).then((done) => {
          if (done.length) console.log('Pronósticos resueltos:', done.join(', '));
        }),
        env.JUEGO ? env.JUEGO.get(env.JUEGO.idFromName('grupo')).stockTick(deps.now.toISOString()) : Promise.resolve(),
      ]).then((rs) => {
        for (const r of rs) if (r.status === 'rejected') console.error('Tarea programada:', r.reason);
      }),
    );
  },
} satisfies ExportedHandler<Env>;

/** Precios de Twelve Data: su licencia gratis no permite mostrar los de la clave de Rueda a otras personas. */
const OWNER_ONLY = new Set(['/api/watchlist', '/api/eod', '/api/quotes', '/api/history', '/api/intraday', '/api/compare', '/api/portfolio', '/api/portfolio/xray', '/api/practica', '/api/practica/traer', '/api/news/symbol', '/api/company', '/api/company/factors', '/api/thermometer', '/api/lookup']);
/**
 * Lo que un amigo sí ve con su propia clave de Twelve Data (la de la liga): su lista, sus precios, sus gráficos,
 * comparar, el termómetro y los titulares por acción. Lo atiende el Durable Object del juego, con su caché aparte.
 */
const FRIEND_KEYED = new Set(['/api/watchlist', '/api/quotes', '/api/history', '/api/intraday', '/api/compare', '/api/thermometer', '/api/news/symbol', '/api/lookup']);

async function route(req: Request, env: Env, url: URL, role: Role, email: string | null, ctx: ExecutionContext): Promise<Response | null> {
  const p = url.pathname;
  // Paso del login del conector de Claude (el conector vive en el Worker mercados-mcp).
  if (p === '/conector/identidad' && req.method === 'GET') return connectorIdentity(url, env, role, email);
  if (!p.startsWith('/api/')) return null;

  const now = new Date();
  const mock = isMock(url, env);
  const deps: Deps = {
    kv: env.CACHE,
    now,
    twelveKey: env.TWELVE_DATA_API_KEY,
    fredKey: env.FRED_API_KEY,
    finnhubKey: env.FINNHUB_API_KEY,
    coingeckoKey: env.COINGECKO_API_KEY,
  };

  if (OWNER_ONLY.has(p) && role !== 'owner') {
    if (FRIEND_KEYED.has(p) && env.JUEGO && email) return friendPanel(req, env.JUEGO, url, email, mock, now);
    throw new ApiError(
      'forbidden',
      403,
      'Los precios de mercado son solo para el dueño de la app: la licencia gratis de Twelve Data no permite mostrarlos a otras personas.',
    );
  }
  if ((p === '/api/people' || p.startsWith('/api/people/')) && role !== 'owner') {
    throw new ApiError('forbidden', 403, 'Solo el dueño de la app decide quién entra.');
  }
  if (p === '/api/games' || p.startsWith('/api/games/')) return games(req, env, url, role, email, deps, mock);
  if (p === '/api/ia' || p.startsWith('/api/ia/')) return iaRoutes(req, env, url, role, email, deps, mock, ctx);

  if (req.method === 'GET') {
    switch (p) {
      case '/api/status':
        // A los amigos no se les muestra la configuración ni el consumo de créditos. El estado de la bolsa
        // («Rueda abierta / cerrada») sale del horario de la NYSE, no de Twelve Data: lo ven todos.
        if (role !== 'owner') {
          return json({ role, now: now.toISOString(), market: { open: usMarketOpen(now) }, birthday: await birthdayToday(env, role, email, now), version: env.VERSION ?? null });
        }
        return json({
          role,
          market: { open: usMarketOpen(now) },
          config: configStatus(env),
          credits: { used: await creditsUsed(env.CACHE, now), cap: DAILY_CREDIT_CAP, plan: 800 },
          // Hasta cuándo están cargados los feriados de la NYSE (después solo se excluyen fines de semana).
          marketCalendarUntil: NYSE_CALENDAR_UNTIL,
          // Solo el día del cumpleaños del dueño (OWNER_BIRTHDAY): un detalle chico en el panel, para todos.
          birthday: await birthdayToday(env, role, email, now),
          mock,
          now: now.toISOString(),
          version: env.VERSION ?? null,
        });

      case '/api/watchlist':
        return json({ symbols: await getWatchlist(env.CACHE), max: MAX_SYMBOLS });

      // Práctica simulada: la cartera de base y las velas del universo de las reglas; las cuentas las hace el panel.
      case '/api/practica':
        return jsonText(mock ? await mockPracticaView(env.CACHE, now) : await practicaView(env.CACHE, now));

      // Lista diaria: cierres guardados (no gasta créditos; los renueva la tarea programada).
      case '/api/eod':
        return json(mock ? await mockEodView(env.CACHE, now) : await eodView(env.CACHE));

      case '/api/quotes': {
        const symbols = await getWatchlist(env.CACHE);
        const res = mock ? mockQuotes(symbols, now) : await quotes(deps, symbols, url.searchParams.get('refresh') === '1');
        return json({ ...res, credits: { used: await creditsUsed(env.CACHE, now), cap: DAILY_CREDIT_CAP } });
      }

      // Buscador: abre la ficha de un símbolo que no está en las listas, con un tope de 20 nuevos al día. El precio, de
      // Finnhub (el dueño; no gasta créditos) o, si no lo tiene, de Twelve Data. Sin símbolo, cuántos se abrieron hoy.
      case '/api/lookup': {
        const raw = url.searchParams.get('symbol');
        if (raw == null) return json(await lookupStatus(env.CACHE, now));
        const source = mock
          ? finnhubFirst({ ...deps, finnhubKey: 'demo', fetch: fakeFinnhub }, twelveSource(deps, async (s) => mockLookupQuote(s, now)))
          : finnhubFirst(deps);
        return json(await lookup(deps, raw, { force: url.searchParams.get('refresh') === '1', source }));
      }

      // Sugerencias del buscador (SEC, públicas): para todos.
      case '/api/search': {
        const q = searchQuery(url.searchParams.get('q') ?? '');
        return json({ q, results: mock ? mockSearch(q) : await suggest(q) });
      }

      case '/api/history': {
        const symbol = await listedOrLooked(env.CACHE, url, now, 'historiales');
        const range = rangeParam(url);
        const r = mock ? mockHistory(symbol, now, range) : await history(deps, symbol, range);
        // Indicadores, velas y volumen pesan más que los cierres: van solo si se piden (la ficha sí, los minigráficos no).
        return json(url.searchParams.get('ind') === '1' ? r : { ...r, indicators: undefined, bars: undefined });
      }

      // Velas dentro del día para los rangos «1D» y «5D» de la ficha: 1 crédito por pedido, guardado como los precios.
      case '/api/intraday': {
        const symbol = await listedOrLooked(env.CACHE, url, now, 'gráficos del día');
        const range = url.searchParams.get('range');
        if (!isIntradayRange(range)) throw new ApiError('bad_request', 400, 'Rango no válido. Usa 1D o 5D.');
        return json(mock ? mockIntraday(symbol, now, range) : await intraday(deps, symbol, range));
      }

      case '/api/compare': {
        const list = await knownSymbols(env.CACHE);
        const symbols = compareSymbols((url.searchParams.get('symbols') ?? '').split(','));
        const outside = symbols.filter((s) => !list.includes(s));
        if (outside.length) throw new ApiError('bad_request', 400, `${outside.join(', ')} no está en tus listas.`);
        const range = rangeParam(url);
        return json(mock ? mockCompare(symbols, now, range) : await compare(deps, symbols, range));
      }

      case '/api/portfolio': {
        const src = mock ? mockPriceSource(await getWatchlist(env.CACHE), now) : kvSource(deps);
        return json(await valuePortfolio(await readTrades(env.CACHE), src));
      }

      // Rayos X de la cartera: composición y riesgo con lo ya guardado (perfil de Finnhub para sector y país).
      case '/api/portfolio/xray': {
        const list = await getWatchlist(env.CACHE);
        const src = mock ? mockPriceSource(list, now) : kvSource(deps);
        const profileOf: ProfileOf = async (symbol) => {
          const r = mock ? mockCompany(symbol, now) : await companyData(deps, symbol);
          if (!r.enabled || !r.applicable) return null;
          const p = r.data.profile;
          return p ? { industry: p.industry, country: p.country } : 'etf';
        };
        return json(await portfolioXray(await valuePortfolio(await readTrades(env.CACHE), src), src, profileOf, now));
      }

      // Titulares públicos (RSS): también para los amigos.
      case '/api/news':
        return json(mock ? mockNews(now) : await marketNews(deps));

      // Resumen del día: lo publica cada mañana la tarea programada del dueño (conector, `publicar_resumen`) con
      // titulares y datos públicos, así que lo ven todos. Solo se lee lo guardado.
      case '/api/resumen':
        return json(mock ? mockSummary(now) : await readSummaries(env.CACHE));

      // Titulares de un símbolo de la lista (la lista es del dueño) o abierto con el buscador.
      case '/api/news/symbol': {
        const symbol = await listedOrLooked(env.CACHE, url, now, 'titulares por acción');
        const name = (await quoteName(env.CACHE, symbol)) ?? (await lookedUp(env.CACHE, symbol, now))?.quote?.name ?? null;
        const items = mock ? mockSymbolNews(symbol, now) : await symbolNews(deps, symbol, name);
        return json({ symbol, items, fetchedAt: now.toISOString() });
      }

      // Datos de la empresa (Finnhub: solo el dueño, por sus términos). Sin clave responde `enabled: false`.
      case '/api/company': {
        const symbol = await listedOrLooked(env.CACHE, url, now, 'datos de empresa');
        return json(mock ? mockCompany(symbol, now) : await companyData(deps, symbol));
      }

      // Notas por factores (A–F) frente a las comparables de Finnhub: solo el dueño.
      case '/api/company/factors': {
        const symbol = await listedOrLooked(env.CACHE, url, now, 'notas por factores');
        return json(mock ? mockFactors(symbol, now) : await factorGrades(deps, symbol));
      }

      // Resultados de la SEC, anuales y trimestrales (dominio público): para todos y de cualquier acción, no solo las de
      // las listas.
      case '/api/financials': {
        const symbol = secSymbol(url);
        return json(mock ? mockFinancials(symbol, now) : await financials(deps, symbol));
      }

      // Flujo de caja, inversión, deuda, caja y patrimonio de la SEC (públicos): para los ratios y el DCF de la ficha.
      case '/api/fundamentals': {
        const symbol = secSymbol(url);
        return json(mock ? mockFundamentals(symbol, now) : await fundamentals(deps, symbol));
      }

      // Calidad del negocio con los informes de la SEC (públicos): ROIC, Piotroski, dividendos, recompras y acciones.
      case '/api/quality': {
        const symbol = secSymbol(url);
        return json(mock ? mockQuality(symbol, now) : await quality(deps, symbol));
      }

      // Lo que la empresa presentó a la SEC (la lista pública de EDGAR), con enlace a cada documento.
      case '/api/filings': {
        const symbol = secSymbol(url);
        return json(mock ? mockFilings(symbol, now) : await filings(deps, symbol));
      }

      case '/api/peru':
        return json(mock ? mockPeru(now) : await peru(deps));

      case '/api/peru-markets':
        return json(mock ? mockPeruMarkets(now) : await peruMarkets(deps));

      // Termómetro del S&P 500 (SPY de Twelve Data): solo el dueño, como los precios.
      case '/api/thermometer':
        return json(mock ? mockThermometer(now) : await thermometer(deps));

      case '/api/usa':
        return json(mock ? mockUsa(now) : await usa(deps));

      // Cripto (CoinGecko, plan Demo con atribución): para todos. Sin COINGECKO_API_KEY, `enabled: false`.
      case '/api/crypto':
        return json(mock ? mockCrypto(now) : await crypto(deps));

      // Posición de los fondos en materias primas (CFTC, dominio público): para todos.
      case '/api/cot':
        return json(mock ? mockCot(now) : await cot(deps));

      // Lo que espera el mercado (Polymarket): para todos. Los fijados los elige el dueño.
      case '/api/polymarket':
        return json(mock ? mockPolymarket(now, await readPins(env.CACHE)) : await polymarket(deps));

      // Hechos de importancia de la SMV (públicos): la lista general o, con ?symbol=, los de esa empresa.
      case '/api/smv': {
        const raw = url.searchParams.get('symbol');
        const symbol = raw == null ? undefined : raw.trim().toUpperCase();
        return json(mock ? mockSmv(now, symbol) : await smvView(env.CACHE, now, symbol));
      }

      // Curva del Tesoro de EE. UU. (FRED): datos públicos.
      case '/api/curve':
        return json(mock ? mockCurve(now) : await curve(deps));

      // Cuenta de Hapi de quien pide, cifrada: el servidor no puede leerla (la abre el navegador con su frase).
      case '/api/hapi':
        return json(await readStore(env.CACHE, needEmail(email)));

      // Para valorizar la cuenta: precios guardados del panel (solo el dueño, sin créditos) y el dólar del BCRP.
      case '/api/hapi/market': {
        const symbols = [...new Set((url.searchParams.get('symbols') ?? '').split(',').map((s) => s.trim().toUpperCase()))]
          .filter((s) => SYMBOL_RE.test(s) && isUsEquity(s))
          .slice(0, 100);
        const src = role === 'owner' && symbols.length ? (mock ? mockPriceSource(symbols, now) : kvSource(deps)) : null;
        return json(await hapiMarket(src, symbols, () => usdPenOf(env, mock, now)));
      }

      // Pronósticos del grupo: datos públicos, juegan el dueño y los amigos.
      case '/api/forecasts':
        return json(await forecastView(env.CACHE, needEmail(email), now, mock ? mockForecastExtras(now) : {}));

      // Quién puede entrar (solo el dueño): la lista de Rueda y cómo quedó la última copia a Cloudflare Access.
      case '/api/people':
        return json(await peopleView(env));

      case '/api/calendar': {
        // Fechas oficiales cargadas en el código (sin APIs) y, solo para el dueño, los resultados de las
        // acciones de su lista (Finnhub: sus términos no permiten mostrarlos a otras personas).
        const days = Math.min(366, Math.max(1, Math.round(Number(url.searchParams.get('days'))) || 120));
        const tz = env.TIMEZONE || 'America/Lima';
        const owner = role === 'owner';
        let companies = null;
        if (owner) {
          // Resultados de las dos listas (la diaria también).
          const list = await knownSymbols(env.CACHE);
          const today = isoDate(now, tz);
          companies = mock ? mockCompanyCalendar(list, now, today) : await companyCalendar(deps, list, today);
        }
        const { events: companyEvents = [], ...companyInfo } = companies ?? {};
        // El cumpleaños del dueño en la agenda de todos (pidió que lo vea el grupo). No es un dato del mercado: no va
        // al conector de Claude.
        const bday = nextBirthday(env.OWNER_BIRTHDAY, now, tz);
        const until = isoDate(new Date(now.getTime() + days * 86_400_000), tz);
        return json({
          birthday: bday && bday <= until ? { date: bday, alias: await ownerAlias(env, role, email), mine: owner } : null,
          loaded: EVENTS.length > 0,
          events: upcoming([...EVENTS, ...companyEvents], now, days, tz),
          coverage: CALENDAR_UNTIL,
          sources: sourcesFor(owner),
          ...(companies ? { companies: companyInfo } : {}),
          now: now.toISOString(),
        });
      }
    }
  }

  // Cartera simulada: agregar (POST con la operación) o borrar (DELETE ?id=…); responde la cartera ya valorizada.
  if (p === '/api/portfolio' && (req.method === 'POST' || req.method === 'DELETE')) {
    sameOrigin(req, url);
    const list = await getWatchlist(env.CACHE);
    const src = mock ? mockPriceSource(list, now) : kvSource(deps);
    if (req.method === 'POST') await addTrade(deps, src, await req.json().catch(() => null), list);
    else await deleteTrade(deps, url.searchParams.get('id') ?? '');
    return json(await valuePortfolio(await readTrades(env.CACHE), src));
  }

  // Práctica simulada: guardar la cartera de base (POST), dejar de practicar (DELETE) o traer ya los cierres que
  // falten (POST /api/practica/traer: una pasada, como la de la tarea programada). Responde lo mismo que el GET.
  if ((p === '/api/practica' && (req.method === 'POST' || req.method === 'DELETE')) || (p === '/api/practica/traer' && req.method === 'POST')) {
    sameOrigin(req, url);
    if (p === '/api/practica/traer') {
      if (!mock) await refreshPractica(deps);
    } else if (req.method === 'POST') await saveConfig(env.CACHE, validateConfig(await req.json().catch(() => null), now));
    else await deleteConfig(env.CACHE);
    return jsonText(mock ? await mockPracticaView(env.CACHE, now) : await practicaView(env.CACHE, now));
  }

  // Pronósticos: guardar uno (POST) o el nombre para el ranking (PUT /api/forecasts/name). Responde todo actualizado.
  if ((p === '/api/forecasts' && req.method === 'POST') || (p === '/api/forecasts/name' && req.method === 'PUT')) {
    sameOrigin(req, url);
    const who = needEmail(email);
    const body = await req.json().catch(() => null);
    const extra: Partial<Store> = {};
    if (p === '/api/forecasts') extra.entries = [await submitForecast(env.CACHE, who, now, body)];
    else {
      const a = await setAlias(env.CACHE, who, (body as { alias?: unknown } | null)?.alias);
      extra.aliases = { [a.pid]: a.alias };
    }
    const demo = mock ? mockForecastExtras(now) : null;
    return json(
      await forecastView(env.CACHE, who, now, {
        extra: { entries: [...(demo?.extra.entries ?? []), ...(extra.entries ?? [])], aliases: { ...demo?.extra.aliases, ...extra.aliases } },
        results: demo?.results,
      }),
    );
  }

  // Cuenta de Hapi cifrada: guardarla (PUT) o borrarla (DELETE). Cada uno solo toca la suya.
  if (p === '/api/hapi' && (req.method === 'PUT' || req.method === 'DELETE')) {
    const who = needEmail(email);
    if (req.method === 'DELETE') {
      const origin = req.headers.get('Origin');
      if (origin && origin !== url.origin) throw new ApiError('bad_request', 403, 'Origen no permitido.');
      await deleteStore(env.CACHE, who);
      return json({ ok: true });
    }
    sameOrigin(req, url);
    return json(await saveStore(env.CACHE, who, now, await req.json().catch(() => null)));
  }

  // Personas: agregar (POST) o quitar (DELETE) un correo, con el correo en el cuerpo (no en la URL, que queda en los
  // registros), o volver a copiar la lista a Access (POST /api/people/sync). Cada cambio se copia a Access.
  if ((p === '/api/people' && (req.method === 'POST' || req.method === 'DELETE')) || (p === '/api/people/sync' && req.method === 'POST')) {
    sameOrigin(req, url);
    if (p === '/api/people/sync') return json(await syncPeople(env, now));
    const body = await req.json().catch(() => null);
    return json(req.method === 'POST' ? await addPerson(env, body, now) : await removePerson(env, body, now));
  }

  // Polymarket: el dueño fija (POST {url}) o quita (DELETE {slug}) un evento de «Lo que espera el mercado».
  if (p === '/api/polymarket/pins' && (req.method === 'POST' || req.method === 'DELETE')) {
    if (role !== 'owner') throw new ApiError('forbidden', 403, 'Solo el dueño de la app elige los mercados fijados.');
    sameOrigin(req, url);
    const body = await req.json().catch(() => null);
    if (mock) {
      // En local no se consulta Polymarket: solo se guarda la lista.
      const pins = await readPins(env.CACHE);
      const slug = req.method === 'POST' ? slugFromUrl(String((body as { url?: unknown } | null)?.url ?? '')) : String((body as { slug?: unknown } | null)?.slug ?? '');
      if (!slug) throw new ApiError('bad_request', 400, 'Pega el enlace de un evento de Polymarket (polymarket.com/event/…).');
      const next = req.method === 'POST' ? [...pins.filter((s) => s !== slug), slug] : pins.filter((s) => s !== slug);
      await env.CACHE.put('polymarket-fijados', JSON.stringify(next));
      return json(mockPolymarket(now, next));
    }
    return json(req.method === 'POST' ? await pinEvent(deps, body) : await unpinEvent(deps, body));
  }

  // Guarda la lista diaria y pide ya los cierres de hasta 4 símbolos nuevos (el resto, la tarea programada).
  if (p === '/api/eod' && req.method === 'PUT') {
    sameOrigin(req, url);
    const symbols = validateEodList(await req.json().catch(() => null), await getWatchlist(env.CACHE));
    await env.CACHE.put('watchlist-eod', JSON.stringify(symbols));
    if (!mock) await refreshEod(deps, { max: EOD_NEW_NOW, onlyNew: true });
    return json(mock ? await mockEodView(env.CACHE, now) : await eodView(env.CACHE));
  }

  if (p === '/api/watchlist' && req.method === 'PUT') {
    sameOrigin(req, url);
    const symbols = validateWatchlist(await req.json().catch(() => null));
    await saveWatchlist(env.CACHE, symbols);
    return json({ symbols, max: MAX_SYMBOLS });
  }

  return json({ error: { code: 'not_found', message: 'Ruta desconocida', provider: null } }, { status: 404 });
}

/**
 * Login del conector: el Worker mercados-mcp manda aquí al navegador con un `state`. Access ya
 * confirmó el correo, así que se lo devolvemos firmado y con 2 minutos de validez. El `state` solo
 * sirve en el navegador que empezó el login (cookie del conector), y el destino es fijo (MCP_URL).
 */
async function connectorIdentity(url: URL, env: Env, role: Role, email: string | null): Promise<Response> {
  const state = url.searchParams.get('state') ?? '';
  const mcpUrl = (env.MCP_URL ?? '').replace(/\/+$/, '');
  if (!mcpUrl || (env.LOGIN_LINK_SECRET ?? '').length < 32) {
    return htmlPage('Conector sin configurar', '<p>Falta MCP_URL o LOGIN_LINK_SECRET en la app.</p>', 503);
  }
  if (!state || state.length > 1024) {
    return htmlPage('No se pudo conectar Claude', '<p>El enlace está incompleto. Vuelve a conectar desde Claude.</p>', 400);
  }
  if (role !== 'owner' || !email) {
    return htmlPage('Conector solo para el dueño', '<p>Por ahora el conector de Claude solo está disponible para el dueño de la app.</p>', 403);
  }
  const target = new URL('/callback', mcpUrl);
  target.searchParams.set('state', state);
  target.searchParams.set('identidad', await signPayload({ state, email, exp: Date.now() + 2 * 60_000 }, env.LOGIN_LINK_SECRET));
  return new Response(null, { status: 302, headers: { Location: target.toString(), 'Cache-Control': 'no-store' } });
}

/**
 * Los otros juegos de la hoja «Juego»: 2/3 del promedio, gráfico del día y liga de acciones. GET: lo que ve quien
 * pide. POST /dos-tercios elige el número de la semana, /grafico responde el del día y /liga conecta la clave de
 * Twelve Data o da una orden. El gráfico usa datos públicos (BCRP y FRED, de las mismas cachés del panel); la liga,
 * la clave de cada jugador. Los atiende el mismo Durable Object del mercado.
 */
async function games(req: Request, env: Env, url: URL, role: Role, email: string | null, deps: Deps, mock: boolean): Promise<Response> {
  if (!env.JUEGO) throw new ApiError('not_configured', 503, 'Los juegos no están configurados.');
  const p = url.pathname;
  const now = deps.now;
  const pid = await playerId(needEmail(email));
  const who = { pid, alias: await readAlias(env.CACHE, pid), owner: role === 'owner' };
  const data = <T>(get: () => Promise<{ data: T }>) => get().then((r) => r.data, () => null);
  const input = mock
    ? gamesInput(mockPeru(now).data, mockPeruMarkets(now).data, mockUsa(now).data, true)
    : gamesInput(...(await Promise.all([data(() => peru(deps)), data(() => peruMarkets(deps)), data(() => usa(deps))])));
  const game = env.JUEGO.get(env.JUEGO.idFromName('grupo'));
  const at = now.toISOString();
  let r: Reply<GamesView>;
  if (req.method === 'GET' && p === '/api/games') {
    if (mock) {
      // En local no corre la tarea programada: los cierres de la liga se hacen al ver.
      await game.seedDemoGames(at, input);
      await game.stockTick(at, true);
    }
    r = await game.games(who, at, input);
  } else if (req.method === 'POST' && ['/api/games/dos-tercios', '/api/games/grafico', '/api/games/liga'].includes(p)) {
    sameOrigin(req, url);
    const body = await req.json().catch(() => null);
    if (p === '/api/games/dos-tercios') r = await game.pick(who, body, at, input);
    else if (p === '/api/games/grafico') r = await game.answer(who, body, at, input);
    else r = await game.league(who, body, at, input);
  } else {
    return json({ error: { code: 'not_found', message: 'Ruta desconocida', provider: null } }, { status: 404 });
  }
  if ('error' in r) throw new ApiError(r.error.status === 403 ? 'forbidden' : 'bad_request', r.error.status, r.error.message);
  return json(r.view);
}

/**
 * Claude dentro de Rueda (services/ia.ts), para el dueño y los amigos: GET /api/ia dice si está encendido y cuánto le
 * queda hoy a quien pregunta; POST /reporte lee un reporte de la SEC, /ficha explica los números de una ficha y
 * /pregunta responde con los datos públicos del panel. Todo pasa por el libro del gasto (Durable Object del juego).
 * Sin ANTHROPIC_API_KEY responde `on: false` y la pantalla no muestra nada de esto.
 */
async function iaRoutes(req: Request, env: Env, url: URL, role: Role, email: string | null, deps: Deps, mock: boolean, ctx: ExecutionContext): Promise<Response> {
  const p = url.pathname;
  const who = needEmail(email);
  const key = env.ANTHROPIC_API_KEY;
  const juego = env.JUEGO ? env.JUEGO.get(env.JUEGO.idFromName('grupo')) : null;
  const on = !!juego && (mock || !!key);
  if (req.method === 'GET' && p === '/api/ia' && !on) return json({ on: false });
  if (!on || !juego) throw new ApiError('not_configured', 503, 'Las funciones con Claude no están encendidas en esta app.', 'claude');

  const now = deps.now;
  const model = iaModel(env.IA_MODEL);
  const pid = await playerId(who);
  const ia: IaDeps = {
    kv: env.CACHE,
    now,
    timeZone: env.TIMEZONE || 'America/Lima',
    // En local, respuestas de prueba: no se llama a la API ni se gasta.
    claude: mock ? claudeMock(model) : claudeApi(key!, model),
    libro: {
      reservar: (id, tipo, at, lim, clave) => juego.iaReservar(id, tipo, at.toISOString(), lim, clave ?? null),
      cerrar: (id, usd) => juego.iaCerrar(id, usd),
      estado: (id, at) => juego.iaEstado(id, at.toISOString()),
    },
    limites: IA_LIMITS,
    fuentes: fuentesIa(deps, mock),
  };

  if (req.method === 'GET' && p === '/api/ia') return json(iaVista(await ia.libro.estado(pid, now), IA_LIMITS, model, role === 'owner'));
  // Un reporte ya leído (por cualquiera) se muestra sin gastar ni contar.
  if (req.method === 'GET' && p === '/api/ia/reporte') return json({ lectura: await lecturaGuardada(env.CACHE, url.searchParams.get('id') ?? '') });
  if (req.method === 'POST' && ['/api/ia/reporte', '/api/ia/ficha', '/api/ia/pregunta'].includes(p)) {
    sameOrigin(req, url);
    const body = (await req.json().catch(() => null)) as { symbol?: unknown; id?: unknown } | null;
    const estado = async () => iaVista(await ia.libro.estado(pid, now), IA_LIMITS, model, role === 'owner');
    if (p === '/api/ia/reporte') return largo(ctx, async () => ({ ...(await leerReporte(ia, pid, body?.symbol, body?.id)), ia: await estado() }));
    if (p === '/api/ia/ficha') return largo(ctx, async () => ({ explicacion: await explicarFicha(ia, pid, body), ia: await estado() }));
    return largo(ctx, async () => ({ ...(await preguntar(ia, pid, body)), ia: await estado() }));
  }
  return json({ error: { code: 'not_found', message: 'Ruta desconocida', provider: null } }, { status: 404 });
}

/** Los datos públicos que puede usar Claude: los servicios del panel o, en local, los de prueba. */
function fuentesIa(deps: Deps, mock: boolean): Fuentes {
  const now = deps.now;
  return mock
    ? {
        peru: async () => mockPeru(now),
        mercados: async () => mockPeruMarkets(now),
        usa: async () => mockUsa(now),
        curva: async () => mockCurve(now),
        noticias: async () => mockNews(now),
        resultados: async (symbol) => mockFinancials(symbol, now),
        reportes: async (symbol) => mockFilings(symbol, now),
      }
    : {
        peru: () => peru(deps),
        mercados: () => peruMarkets(deps),
        usa: () => usa(deps),
        curva: () => curve(deps),
        noticias: () => marketNews(deps),
        resultados: (symbol) => financials(deps, symbol),
        reportes: (symbol) => filings(deps, symbol),
      };
}

/**
 * Un pedido que puede tardar más de un minuto (Claude leyendo un informe). La respuesta empieza enseguida y manda una
 * línea cada 10 segundos mientras espera, para que ninguna red corte una conexión callada; la última línea trae el
 * resultado (`ok`) o el error. Va como JSON por líneas y siempre con 200: el error viaja adentro.
 */
function largo(ctx: ExecutionContext, work: () => Promise<unknown>): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  const line = (o: unknown) => w.write(enc.encode(`${JSON.stringify(o)}\n`));
  const beat = setInterval(() => void line({ espera: true }).catch(() => {}), 10_000);
  const done = (async () => {
    try {
      await line({ ok: await work() });
    } catch (e) {
      if (!(e instanceof ApiError)) console.error('Claude:', e);
      await line(e instanceof ApiError ? errorBody(e) : { error: { code: 'upstream_error', message: 'No se pudo completar el pedido a Claude.', provider: 'claude' } }).catch(() => {});
    } finally {
      clearInterval(beat);
      await w.close().catch(() => {});
    }
  })();
  // En las pruebas no hay `waitUntil`: el trabajo igual termina mientras se lee la respuesta.
  ctx.waitUntil?.(done);
  return new Response(readable, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/**
 * Un amigo con su propia clave de Twelve Data (game/panel.ts): las mismas rutas que el dueño, pero con su clave y su
 * caché, en el Durable Object del juego. Sin clave, 403.
 */
async function friendPanel(req: Request, juego: NonNullable<Env['JUEGO']>, url: URL, email: string, mock: boolean, now: Date): Promise<Response> {
  const p = url.pathname;
  const q = url.searchParams;
  let op: PanelRequest | null = null;
  if (req.method === 'PUT' && p === '/api/watchlist') {
    sameOrigin(req, url);
    op = { op: 'save-watchlist', body: await req.json().catch(() => null) };
  } else if (req.method === 'GET') {
    if (p === '/api/watchlist') op = { op: 'watchlist' };
    else if (p === '/api/quotes') op = { op: 'quotes', refresh: q.get('refresh') === '1' };
    else if (p === '/api/history') op = { op: 'history', symbol: q.get('symbol') ?? '', range: q.get('range') ?? DEFAULT_RANGE, ind: q.get('ind') === '1' };
    else if (p === '/api/intraday') op = { op: 'intraday', symbol: q.get('symbol') ?? '', range: q.get('range') ?? '' };
    else if (p === '/api/compare') op = { op: 'compare', symbols: (q.get('symbols') ?? '').split(','), range: q.get('range') ?? DEFAULT_RANGE };
    else if (p === '/api/thermometer') op = { op: 'thermometer' };
    else if (p === '/api/news/symbol') op = { op: 'news', symbol: q.get('symbol') ?? '' };
    else if (p === '/api/lookup') op = { op: 'lookup', symbol: q.get('symbol'), refresh: q.get('refresh') === '1' };
  }
  if (!op) return json({ error: { code: 'not_found', message: 'Ruta desconocida', provider: null } }, { status: 404 });
  const r = await juego.get(juego.idFromName('grupo')).panel(await playerId(email), now.toISOString(), op, mock);
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** Dólar interbancario del BCRP (venta) ya guardado: público, para pasar la cuenta de Hapi a soles. */
async function usdPenOf(env: Env, mock: boolean, now: Date): Promise<{ rate: number; date: string } | null> {
  const fx = mock ? mockPeru(now).data.fx.at(-1) : (await env.CACHE.get<Stored<PeruData>>('peru', 'json'))?.data.fx.at(-1);
  return fx ? { rate: fx.sell, date: fx.date } : null;
}

/**
 * El símbolo de `?symbol=` si está en las listas del dueño o lo abrió con el buscador (con precio, en las últimas 36 h):
 * de los demás no se piden historiales ni datos que gasten créditos o escrituras.
 */
async function listedOrLooked(kv: KVNamespace, url: URL, now: Date, what: string): Promise<string> {
  const symbol = (url.searchParams.get('symbol') ?? '').trim().toUpperCase();
  if ((await knownSymbols(kv)).includes(symbol) || (await lookedUp(kv, symbol, now))) return symbol;
  throw new ApiError('bad_request', 400, `Solo hay ${what} de los símbolos de tus listas y de los que abres con el buscador.`);
}

/** El símbolo de `?symbol=` para los datos de la SEC (públicos, de cualquier acción): solo acciones, no divisas ni cripto. */
function secSymbol(url: URL): string {
  const symbol = (url.searchParams.get('symbol') ?? '').trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol) || !isUsEquity(symbol)) throw new ApiError('bad_request', 400, 'Escribe el símbolo de una acción, como SCCO o AAPL.');
  return symbol;
}

/** El correo de Access (en local, dev@localhost): identifica al jugador de los pronósticos. */
function needEmail(email: string | null): string {
  if (!email) throw new ApiError('forbidden', 401, 'Sin sesión: vuelve a entrar a Rueda.');
  return email;
}

function rangeParam(url: URL): Range {
  const range = url.searchParams.get('range') ?? DEFAULT_RANGE;
  if (!isRange(range)) throw new ApiError('bad_request', 400, `Rango no válido. Usa uno de: ${RANGES.join(', ')}.`);
  return range;
}

/** Las escrituras solo se aceptan desde la propia app (además de Access). */
function sameOrigin(req: Request, url: URL): void {
  const origin = req.headers.get('Origin');
  if (origin && origin !== url.origin) throw new ApiError('bad_request', 403, 'Origen no permitido.');
  if (!(req.headers.get('Content-Type') ?? '').includes('application/json')) {
    throw new ApiError('bad_request', 415, 'Usa Content-Type: application/json.');
  }
}

type SecretInfo = { loaded: false } | { loaded: true; length: number; formatOk: boolean };

/** Solo dice si cada secreto está cargado y si su formato parece correcto; nunca muestra valores. */
export function configStatus(env: Env): Record<string, SecretInfo | number> {
  const info = (v: string | undefined, ok: (s: string) => boolean): SecretInfo =>
    v ? { loaded: true, length: v.length, formatOk: ok(v) } : { loaded: false };
  // \u0016 aparece cuando Ctrl+V falla en un prompt oculto de la terminal.
  const clean = (s: string) => !/[\u0000-\u001f]/.test(s);
  return {
    ACCESS_TEAM_DOMAIN: info(env.ACCESS_TEAM_DOMAIN, (s) => /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(s)),
    ACCESS_AUD: info(env.ACCESS_AUD, (s) => /^[0-9a-f]{64}$/.test(s)),
    ALLOWED_EMAILS: info(env.ALLOWED_EMAILS, (s) => clean(s) && s.includes('@')),
    allowedEmailCount: emailList(env.ALLOWED_EMAILS).length,
    OWNER_EMAILS: info(env.OWNER_EMAILS, (s) => clean(s) && s.includes('@')),
    LOGIN_LINK_SECRET: info(env.LOGIN_LINK_SECRET, (s) => clean(s) && s.length >= 32),
    ACCESS_API_TOKEN: info(env.ACCESS_API_TOKEN, (s) => /^[A-Za-z0-9_-]{30,200}$/.test(s)),
    TWELVE_DATA_API_KEY: info(env.TWELVE_DATA_API_KEY, (s) => /^[A-Za-z0-9]{16,64}$/.test(s)),
    FRED_API_KEY: info(env.FRED_API_KEY, (s) => /^[a-z0-9]{32}$/.test(s)),
    FINNHUB_API_KEY: info(env.FINNHUB_API_KEY, (s) => /^[A-Za-z0-9]{10,64}$/.test(s)),
    COINGECKO_API_KEY: info(env.COINGECKO_API_KEY, (s) => /^CG-[A-Za-z0-9]{10,64}$/.test(s)),
    ANTHROPIC_API_KEY: info(env.ANTHROPIC_API_KEY, (s) => /^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(s)),
    OWNER_BIRTHDAY: info(env.OWNER_BIRTHDAY, (s) => parseBirthday(s) !== null),
  };
}

/**
 * El día del cumpleaños del dueño (OWNER_BIRTHDAY, con la fecha de Lima): su nombre del juego, si eligió uno, y si
 * quien pide es el dueño (a él se lo saluda; a los demás se les avisa).
 */
async function birthdayToday(env: Env, role: Role, email: string | null, now: Date): Promise<{ alias: string | null; mine: boolean } | null> {
  if (!isBirthday(env.OWNER_BIRTHDAY, now, env.TIMEZONE || 'America/Lima')) return null;
  return { alias: await ownerAlias(env, role, email), mine: role === 'owner' };
}

/** El nombre del juego del dueño: el de quien pide si es el dueño; si no, el primero que haya entre OWNER_EMAILS. */
async function ownerAlias(env: Env, role: Role, email: string | null): Promise<string | null> {
  const emails = role === 'owner' && email ? [email] : emailList(env.OWNER_EMAILS);
  for (const e of emails) {
    const alias = await readAlias(env.CACHE, await playerId(e));
    if (alias) return alias;
  }
  return null;
}

function withSecurityHeaders(res: Response): Response {
  const r = new Response(res.body, res);
  const h = r.headers;
  h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  h.set('Strict-Transport-Security', 'max-age=31536000');
  // Todo es privado: nada en cachés compartidas; el HTML/JS se revalida siempre.
  if (!h.has('Cache-Control') || !h.get('Cache-Control')!.includes('no-store')) h.set('Cache-Control', 'private, no-cache');
  return r;
}
