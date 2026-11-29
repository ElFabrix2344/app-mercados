# Rueda (antes «Mercados»)

**Rueda** es el nombre visible desde el 22 de octubre de 2026, por la rueda de bolsa. Los nombres técnicos (Workers `mercados` y `mercados-mcp`, sus direcciones, la KV, el scope OAuth y las claves de localStorage) siguen como «mercados» a propósito: cambiarlos rompería el acceso, el conector y las preferencias guardadas.

Panel personal y privado de mercados: precios de **Twelve Data**, datos de Perú del **BCRP** y de EE. UU. de **FRED**, en un **Cloudflare Worker** protegido con **Cloudflare Access**. Diseño «Terminal» (solo modo oscuro).

```
Navegador ─► Cloudflare Access (login con tu correo) ─► Worker «mercados» ─► Twelve Data / BCRP / FRED
                                                            │  ▲                     │
Claude ─► Worker «mercados-mcp» (OAuth propio) ─────────────┘  └─ /conector/identidad └─► KV (caché y freno, compartida)
```

## Cómo funciona

- **Worker en TypeScript** que sirve el frontend estático (JS sin framework, en `public/`) y una API pequeña. Valida el JWT de Access en cada petición y que el correo sea del dueño o esté en «Personas»; si falta configuración no sirve nada (falla cerrado), también si no hay `OWNER_EMAILS`.
- **Fuentes**
  - Twelve Data: `/quote` y `/time_series` (1 crédito por símbolo; plan gratis: 800/día y 8/min).
  - BCRP (BCRPData, sin clave): `PD04637PD`/`PD04638PD` (dólar interbancario compra/venta), `PD12301MD` (tasa de referencia), `PN01273PM` (inflación de Lima a 12 meses), `PD04701XD` (cobre en Londres, en centavos de US$ por libra; se muestra en US$), `PD04704XD` (oro en Londres, US$ por onza troy), `PD04650MD` (reservas internacionales netas, millones de US$), `PD38026MD` (índice general de la BVL), `PD31893DD` y `PD31894DD` (bono del gobierno peruano a 10 años en soles y en dólares) y `PD04719XD` (Tesoro de EE. UU. a 10 años). La API devuelve las series ordenadas por código, no en el orden pedido: `getBcrp` las reacomoda.
  - BCRP, encuesta de expectativas (mensual): `PD12912AM` (inflación esperada a 12 meses), `PD38048AM` (PBI) y `PD38049AM` (tipo de cambio).
  - FRED: `DGS10` (bono del Tesoro a 10 años), `DFF` (tasa de la Fed), `CPIAUCSL` con `units=pc1` (inflación anual), `DFEDTARU`/`DFEDTARL` (rango objetivo de la Fed) y la curva del Tesoro de `DGS1MO` a `DGS30`.
  - Finnhub (opcional, clave gratis propia): `/calendar/earnings` (fechas de resultados trimestrales) y, para la ficha, `/stock/profile2`, `/stock/metric`, `/stock/recommendation`, `/stock/earnings` y `/stock/peers`. Solo para el dueño.
  - SEC EDGAR (sin clave, dominio público): el buscador `efts.sec.gov/LATEST/search-index` (ticker → CIK) y `data.sec.gov/api/xbrl/companyconcept` (un concepto contable por pedido). `www.sec.gov` rechaza a quien no se identifica con un correo, así que no se usa.
- **Caché en KV.** La Cache API no funciona en Workers detrás de Access, así que todo se guarda en KV (plan gratis: 1.000 escrituras/día).
  - Precios: el panel pide cada 10 min y cada símbolo se renueva por separado. Acciones y ETF solo con la bolsa de Nueva York abierta (lunes a viernes, 9:30–16:00 hora de NY, sin los feriados ni los cierres a la 1:00 p. m. del calendario oficial de la NYSE, cargado hasta 2027 en `lib/market-hours.ts`) y una vez más tras el cierre. Divisas y cripto, siempre. «Actualizar» renueva si el dato tiene más de 30 s.
  - Historial de **5 años** por símbolo, cada 12 h: Twelve Data cobra 1 crédito por consulta sin importar cuántos días traiga. Los rangos 1M, 3M, 6M, YTD, 1A, 3A y 5A se recortan de esa misma caché y miden el rendimiento desde el cierre anterior al inicio (YTD, desde el 31 de diciembre). BCRP y FRED: cada 6 h.
  - **Freno:** la app gasta como máximo 600 créditos de Twelve Data al día; el resto queda para el conector de Claude. Pasado el freno se muestran los últimos precios guardados.
- **Dentro del día (19 nov):** la ficha tiene también «1D» (la última rueda, en velas de 5 minutos, con la línea del cierre anterior) y «5D» (las últimas cinco, en velas de 30 minutos). Divisas y cripto: 24 horas y 5 días. Cada pedido cuesta 1 crédito y se guarda como los precios (unos 10 minutos con la bolsa abierta). Horas de Lima; con velas y volumen, sin los indicadores de cierres diarios.
- **Exportar a Excel:** los botones «CSV» arman el archivo en el navegador (comas, punto decimal y BOM UTF-8, como lo lee Excel con la configuración es-PE). Son los cierres, rendimientos diarios e indicadores del rango, en la ficha; los cierres alineados y la base 100, en Comparar; y las series de Perú y EE. UU., que también ven los amigos.
- **Indicadores técnicos (ficha):** medias móviles de 50 y 200 días, bandas de Bollinger (20 días, 2 desviaciones) y RSI de 14 días (suavizado de Wilder) en `lib/indicators.ts`. Se calculan en el servidor con los 5 años guardados y después se recortan al rango, así la MM200 existe desde el primer día de cualquier rango. Se prenden y apagan en la leyenda del gráfico (la elección queda guardada en el navegador).
- **Velas, volumen y MACD (ficha):** el historial de 5 años guarda también apertura, máximo, mínimo y volumen de cada día (`bars` en `hist5:<símbolo>`; los registros de antes se renuevan una vez, 1 crédito por símbolo). Las velas se ven hasta 1 año (en 3 y 5 años serían de menos de 1 px): huecas si el día cerró más arriba de lo que abrió y rellenas si cerró más abajo, porque el verde y el rojo se confunden con daltonismo (ΔE 2,2 en el validador). El volumen va en un panel aparte (nunca dos escalas en un gráfico); en acciones es el consolidado de las bolsas de EE. UU., verificado contra Nasdaq (BAP, 21 oct: 392.500 frente a 392.494). El MACD (12, 26, 9) es la media exponencial de 12 días menos la de 26, con su señal de 9 y el histograma, en otro panel; coincide con el de Twelve Data hasta el cuarto decimal. Todos los paneles de la ficha usan una franja por día, así el cursor marca el mismo día en todos. El CSV de la ficha suma apertura, máximo, mínimo, volumen y MACD.
- **Banco de pruebas (11 nov, pestaña «Probar» de la ficha).** Para quien quiere operar en días o semanas: qué habría pasado, antes de poner plata. Todo se calcula en el navegador con los 5 años que el servidor ya guarda, sin créditos; las cuentas están en `public/bench-core.js` (con pruebas).
  - **Probar una regla:** ruptura de máximos de 20 días, retroceso en tendencia alcista, comprar después de un buen reporte de resultados, cruce de medias 20/50 o 50/200, o RSI 30/70.
    - Se decide con el cierre de cada día y se ejecuta en la apertura del siguiente (sin mirar el futuro), una posición a la vez, con tu monto por operación. Opcionales: un stop en % y un máximo de días.
    - Con las comisiones de Hapi de cada orden (plan estándar o Prime) y los cargos de la SEC y FINRA al vender. La cripto y las divisas, sin comisiones.
    - Se compara con solo mantener y con entrar al azar: 1 000 pruebas con las mismas operaciones, igual de largas, en días al azar.
    - Muestra el resultado en dólares y en %, las operaciones ganadas, la ganancia y la pérdida promedio, cuánto se llevaron las comisiones, la peor caída y la peor racha, el resultado por año, las operaciones (con CSV) y el último año con las compras y ventas marcadas.
  - **Después de resultados:** cómo reaccionó el precio a cada reporte (del cierre anterior al siguiente) y cuánto más se movió en los 5 y 20 días hábiles siguientes, separando las reacciones buenas de las malas. Las fechas salen de los 8-K con resultados que la empresa presentó a la SEC (`/api/filings`, campo `earnings`). Con el SPY en tu lista, se le puede restar lo que hizo el mercado.
  - **Estacionalidad:** rendimiento de cada mes por año (último cierre del mes anterior al último del mes), del año, el promedio de cada mes y en cuántos años subió. Mapa de calor divergente azul (sube) ↔ rojo (baja) con gris al medio, como pide la guía de gráficos, y el número en cada celda; el tope del color es el percentil 90 de los movimientos del símbolo. El mes en curso no entra al promedio.
  - **No recomienda:** dice qué habría pasado con una regla, no qué va a pasar. No cuenta impuestos, dividendos ni la diferencia entre el precio de compra y el de venta.
- **Comparar:** de 2 a 4 símbolos de la lista en base 100, con rendimiento, volatilidad, mayor caída y la correlación de los rendimientos diarios. Solo cuentan los días en que todos cotizan (la cripto también cotiza los fines de semana). Sale de la misma caché del historial: normalmente no gasta créditos.
- **Termómetro del S&P 500** (hoja «Mercados», arriba de la columna derecha; el dueño y los amigos con su clave; `services/thermometer.ts`): cuánto se mueve el mercado, no hacia dónde. Con los 5 años guardados del SPY (`hist5:SPY`, el mismo crédito cada 12 h que el resto del historial): la volatilidad de 20 días frente a las últimas 500 sesiones (tercios: tranquilo, normal o agitado), el tamaño de un día normal (mediana del movimiento diario), el rango de 2 de cada 3 días, la distancia al máximo, la racha y los días de más de ±3 % frente a lo que esperaría una curva normal, con el gráfico de la volatilidad. Nace de la evaluación del 4 nov: en esas 500 sesiones la dirección no tuvo un patrón aprovechable, así que no se muestra ninguna predicción.
- **Materias primas** (hoja «Mercados», columna izquierda; pedido del usuario el 4 nov): cobre, oro, plata, zinc y petróleo WTI, de las cotizaciones internacionales del BCRP (PD04701XD a PD04705XD; cobre y zinc llegan en centavos de US$ por libra y se muestran en US$). Cada uno con el último dato, la variación a 1 y 12 meses y el gráfico del último año. Datos públicos: también los ven los amigos.
- **Más del Perú** (hoja «Mercados», debajo de Perú y EE. UU., **plegado**; se recuerda si lo abres): BVL, reservas, bonos del Perú a 10 años (en soles y en dólares) y un riesgo país aproximado. Sus gráficos se dibujan al abrirlo. Las tasas cambian en puntos porcentuales y el riesgo país en puntos básicos. Las materias primas y esto salen de un solo pedido al BCRP, guardado aparte de lo demás de Perú (`peru-markets3` en KV), así que si el BCRP falla con ellas el resto se sigue viendo.
  - **Riesgo país aproximado:** bono peruano en dólares a 10 años menos el Tesoro de EE. UU. a 10 años. El EMBIG del BCRP (`PD04709XD`) está detenido desde el 3 de setiembre de 2026, sin aviso.
  - **Hechos de importancia** (SMV, `lib/smv.ts` y `services/smv.ts`; elegido el 4 nov): lo que las empresas que emiten valores en el Perú comunican al mercado (dividendos, juntas, cambios de directorio, emisiones, ofertas), de los últimos 14 días. Su API de datos abiertos es pública pero lenta (unos 10 s por dos meses), así que **los trae la tarea programada** cada 3 horas, solo en los primeros 10 minutos de la hora, a un registro de KV (`smv-hechos`); el panel solo lo lee. Se guardan 14 días de todas las empresas (sin los avisos de información financiera vacíos, que son la mayoría) y 60 días de las que cotizan en EE. UU. (BAP, BVN, SCCO, CPAC e IFS), que salen en su ficha.
- **Cripto** (hoja «Mercados», columna derecha, debajo del termómetro; `lib/coingecko.ts` y `services/crypto.ts`; elegida el 4 nov): bitcoin, ether, solana y XRP de CoinGecko, con la variación en 24 horas, 1 y 12 meses y el gráfico del último año, en las mismas tarjetas que las materias primas. Su plan Demo (gratis, `COINGECKO_API_KEY`) deja mostrarlos **citando la fuente cerca de los datos**, así que los ven también los amigos. La clave va en el encabezado `x-cg-demo-api-key`. Un registro en KV (`crypto`) que se renueva como mucho una vez por hora, con 5 consultas cada vez. Sin la clave, la sección no aparece (el dueño ve cómo prenderla). Bitcoin entra también en la cinta si no está ya en la lista.
- **Posición de los fondos** (hoja «Mercados», columna izquierda, debajo de las materias primas; `lib/cftc.ts` y `services/cot.ts`; elegida el 6 nov, al revisar OpenBB): si los fondos («managed money») están comprados o vendidos en cobre, oro y plata de COMEX y petróleo WTI de NYMEX, y cómo está eso frente al último año, con las 52 semanas en barras. Sale del informe semanal Commitments of Traders de la CFTC (versión *Disaggregated, Futures Only*), que se publica los viernes a las 15:30 de Nueva York con las posiciones del martes. Su API (publicreporting.cftc.gov) no pide clave y la información es de dominio público: la ven todos, citando a la CFTC. Una consulta trae el año de los cuatro contratos (~43 KB); un registro en KV (`cot`) que se renueva como mucho cada 3 horas. El zinc no tiene, porque se negocia en Londres. Describe lo que hicieron los fondos; no predice el precio.
- **Lo que espera el mercado** (hoja «Hoy», columna derecha; `lib/polymarket.ts` y `services/polymarket.ts`, 4 nov): probabilidades de los mercados de predicción de Polymarket (lo que pagan sus apostadores por «sí»), de su API pública Gamma (sin clave).
  - **Contenido:** en «Bolsa y empresas» (etiquetas `business` y `stocks`) y «Política y mundo» (`geopolitics`, `politics` y `world`), los 5 eventos abiertos con más dinero apostado en la semana; los que ya pasaron su fecha no aparecen. Arriba, en «Fijados», los que el dueño agrega pegando su enlace (hasta 6).
  - **Tarjetas:** cada evento muestra hasta 4 opciones con su barra y el cambio en 24 horas. Si son opciones que se excluyen, las más probables; si es una escalera de umbrales o fechas, las más cercanas al 50 %. «Ver en vivo» carga debajo el widget oficial (`embed.polymarket.com`, modo oscuro y sin botones de compra), recién al tocarlo.
  - **Caché:** un registro en KV (`polymarket`, 30 minutos) y la lista de fijados aparte (`polymarket-fijados`).
  - **Kalshi no:** sus términos de datos no dejan mostrar sus datos a otros, guardarlos ni usarlos con IA.
- **Analizar más rápido** (4 nov, «añade las estrellas»: las tres opciones recomendadas para que analizar sea «accesible, rápido»):
  - **Resumen rápido** arriba de la ficha: tendencia (frente a la media de 200 días y RSI), riesgo (volatilidad y mayor caída del año), valoración (P/S frente a la mediana de sus cierres fiscales) y fundamentales (ventas y margen del último año). Describe lo que ya está en la ficha; no predice.
  - **Fundamentales (SEC)** (`services/fundamentals.ts`, `/api/fundamentals`). Trae flujo operativo, inversión en activo fijo, depreciación, caja, deuda, patrimonio y activos de cada año fiscal (`secx:`, 7 días, unas 16 consultas a la SEC). Con eso el panel calcula los múltiplos de «¿Cara o barata?», la rentabilidad y la deuda de «Calidad del negocio» y el DCF.
  - **DCF simple:** el flujo libre crece 5 años y después sigue a perpetuidad. Los cuatro supuestos se cambian a mano: crecimiento (de partida, el de las ventas), perpetuo (2,5 %), tasa (bono a 10 años + 5 pp) y deuda neta. Trae una tabla de sensibilidad.
  - **«Analizar con Claude ↗»** en la ficha y en Comparar: abre claude.ai con la pregunta y los números de Rueda ya escritos (`claude.ai/new?q=`), con la cuenta de quien lo usa. A Rueda no le cuesta nada.
- **Buscador de acciones** (5 nov, `services/lookup.ts`; a la derecha de las pestañas, en todas las hojas; en el celular, una lupa en la barra de arriba; atajo «/»):
  - **Sugerencias:** por nombre o símbolo, del buscador de EDGAR de la SEC (`searchCompanies` en `lib/sec.ts`, `/api/search`). Son públicas, así que las ven todos. De cada empresa va su ticker principal y sus otras clases (BRK.B y BRK.A), sin preferentes ni warrants. Los tickers con punto se buscan con guion, y un nombre con espacios que no aparece se prueba junto («mercado libre» → MELI). Cada instancia del Worker recuerda las búsquedas 10 minutos, sin escribir en KV. Lo que la SEC no tiene (VOO, USD/PEN, BTC/USD) se abre escribiendo el símbolo.
  - **Ficha completa** de cualquier acción, aunque no esté en tus listas: precio, gráfico de 5 años, resumen rápido, P/S, ratios y DCF, SEC, titulares y, para el dueño, Finnhub. Con «Agregar a mi lista» pasa a la lista de seguimiento o, si está llena, a la diaria (solo el dueño).
  - **Precio del dueño desde Finnhub** (5 nov): `/quote` y el nombre de su perfil, sin créditos de Twelve Data, así que una acción nueva le cuesta 1 crédito (el historial). La ficha dice «precio de Finnhub», porque puede diferir por centavos del de la lista. Divisas, cripto, o si Finnhub falla o no tiene el símbolo: Twelve Data. Los amigos siguen con su clave de Twelve Data, porque los términos de Finnhub no dejan mostrar sus datos a otros.
  - **Costo y tope:** cada una nueva usa unos 2 créditos (el precio por `/api/lookup` y los 5 años por `/api/history`; para el dueño, 1), con un tope de 20 nuevas al día por persona (`LOOKUP_DAILY_MAX`, día UTC como los créditos). Las anota el registro `buscadas`: en la KV para el dueño, con 1 escritura por acción nueva o precio renovado, y en la parte de cada amigo del Durable Object (`pn:<pid>:buscadas`), con su clave. Fuera de las listas, el historial, los titulares y los datos de empresa solo se piden de las anotadas con precio en las últimas 36 horas (`lookedUp`). Comparar sigue siendo con las listas.
  - **Minuto lleno:** si se usaron los 8 créditos del minuto (por ejemplo, justo después de que se renovó la lista), la ficha espera y se abre sola al empezar el siguiente, con una cuenta regresiva. El servidor manda cuánto falta (`retryAfter` y el encabezado `Retry-After`). Los pedidos del historial de una acción nueva van de a uno, así se cobra uno solo.
  - **Sin clave**, un amigo ve los resultados de la SEC de la acción que eligió (la sección «Resultados de empresas»).
  - **Recientes:** las últimas 6 quedan en el navegador (`mercados.buscadas`).
- **¿Cara o barata? (10 nov, segunda fase del rumbo nuevo).** La pestaña «Valor» de la ficha compara lo que pide el precio de hoy con la historia de la propia empresa. Las cuentas están en `public/valuation-core.js` (con pruebas), que usan el panel y el servidor:
  - **Múltiplos frente a su historia:** P/E, EV/EBITDA, P/S, P/B y rendimiento del flujo libre de hoy (con los últimos 12 meses), cada uno con su mediana y su rango de 5 años en una barra. La historia usa el precio de cada cierre fiscal, con las acciones ajustadas por splits.
  - **Frente al bono:** lo que rinden las utilidades por cada dólar pagado, contra el Tesoro de EE. UU. a 10 años.
  - **DCF al revés:** además de cuánto valdría con tus supuestos, qué crecimiento hace falta para justificar el precio de hoy.
  - **Pares lado a lado** (en «Comparar con pares», para todos): crecimiento, márgenes, ROE, deuda y, con precio, múltiplos de la acción y hasta 3 comparables.
  - **La ficha tiene seis pestañas:** Resumen, Negocio (resultados y calidad), Valor, Probar (el banco de pruebas, desde el 11 nov), Empresa y Noticias.
- **Claude dentro de Rueda (17 nov).** Con la clave de la API de Claude cargada (`ANTHROPIC_API_KEY`; se cobra aparte del plan Max), tres funciones para todo el grupo. Sin la clave no aparecen.
  - **Resumir un reporte:** en la lista de reportes de la SEC, «Resumir con Claude» abre el documento en sec.gov (con la herramienta `web_fetch` de la API) y deja un titular, de 4 a 7 puntos con las cifras y las frases textuales en que se apoya. Si es un 8-K de resultados, lee el comunicado que va como anexo. Cada reporte se lee una sola vez y queda para todos.
  - **Explicar la ficha:** «Explicar con Claude» toma los números que ya muestra la ficha (precio, tendencia, riesgo, resultados, márgenes, deuda, múltiplos frente a su historia, calidad) y los explica en claro, con lo que convendría revisar antes de decidir.
  - **Pregúntale a Rueda** (hoja «Hoy»): una pregunta de hasta 300 caracteres, respondida con los datos públicos del panel (BCRP, FRED, SEC, calendario y titulares). No ve carteras ni precios al momento.
  - **Topes:** US$ 20 al mes entre todos (10 para reportes, 8 para fichas y 5 para preguntas) y, por persona y por día, 4 reportes nuevos, 6 fichas y 3 preguntas. El gasto se calcula con los tokens que informa la API y los precios de lista del modelo (Opus 5.5; se cambia con `IA_MODEL`). El dueño ve el gasto del mes debajo de «Pregúntale a Rueda». Conviene poner además un límite de gasto en la consola de Anthropic.
  - **Nunca recomienda** comprar ni vender, y solo recibe datos públicos y los números de la ficha de quien pregunta.
- **Valorar por P/S** (pedido del usuario el 4 nov; `services/valuation.ts` y el bloque «P/S» de `app.js`, con las mismas cuentas): P/S = capitalización ÷ ventas de los últimos 12 meses (o del último año fiscal, si la empresa no presenta trimestres). Las ventas y las acciones en circulación (portada del informe más nuevo, `dei:EntityCommonStockSharesOutstanding`) salen de la SEC; el dólar del BCRP, si la empresa reporta en soles. Tres herramientas:
  - **En la ficha** (dueño y amigos con clave): el P/S de hoy, el de cada cierre fiscal de los últimos 5 años (con el precio de ese día y las acciones de la portada siguiente), su mediana y una casilla «P/S objetivo» que da el precio implícito.
  - **Comparador** (sección «Comparar con pares», para todos): la acción y hasta 3 comparables; los precios de tu lista se ponen solos y los demás se escriben a mano. Precio implícito a la mediana de los comparables o al P/S que escribas.
  - **Conector:** `valorar_ps`.
  - **Límites:** no sirve para bancos ni aseguradoras (no informan ventas). Solo pasa a dólares las ventas en soles. En los ADR la capitalización va entre las acciones por ADR (`ADR_RATIO` en `services/financials.ts`: Cementos Pacasmayo, 5); en otros emisores extranjeros se avisa que revisen la proporción. La portada de Credicorp cuenta acciones que tienen sus filiales.
- **Calendario económico:** decisiones de tasas del BCRP y de la Fed, y publicaciones de inflación del INEI y del BLS, en `lib/calendar.ts`. Las fechas se cargan a mano desde cada fuente oficial (`SOURCES`), hoy hasta 2026 para el BCRP y hasta 2027 para las demás (`CALENDAR_UNTIL`). Las horas oficiales se convierten a la hora de Lima, y las fechas que la fuente da como tentativas se marcan así. Si `EVENTS` quedara vacío, el panel oculta la sección y el conector no ofrece la herramienta.
- **Resultados de tus empresas** (solo el dueño, `services/earnings.ts`, cliente en `lib/finnhub.ts`): fechas de resultados trimestrales de las acciones de la lista, de Finnhub. Sus términos no permiten mostrar los datos a otras personas, así que los amigos nunca los reciben. Sin `FINNHUB_API_KEY` la función queda apagada y el calendario sigue igual.
  - Se pide un mes hacia atrás (lo que da el plan gratis) y 120 días hacia adelante, un pedido por acción (sin divisas ni cripto; los ETF no traen fechas). Se guarda en KV por lista (`earnings:<símbolos>`) cada 12 h. Si falla una acción se muestran las demás; si fallan todas, lo último guardado o nada, sin romper el calendario.
  - **Calendario:** cada presentación con el símbolo (abre su ficha), el trimestre fiscal, el momento del día (antes de la apertura, después del cierre o durante la sesión) y el BPA estimado por los analistas.
  - **Ficha:** próximos resultados y, si hubo en el último mes, el último BPA frente al esperado, con la sorpresa en %.
  - **Lista:** un aviso «Resultados en N d» cuando faltan 7 días o menos.
  - El BPA y los ingresos son ajustados (no GAAP) y van en la moneda en que reporta cada empresa; el trimestre es el fiscal.
- **Datos de la empresa** (solo el dueño, `services/company.ts`): en la ficha, perfil (sector, país, bolsa, web), capitalización, PER y BPA de los últimos 12 meses, precio/valor contable, beta, dividendo, margen neto, ROE, crecimiento de ingresos, rango de 52 semanas, recomendación de los analistas (y cómo estaba unos meses antes), sorpresas del BPA de los últimos 4 trimestres y comparables. De Finnhub, guardado 24 h por símbolo en KV (`company:<símbolo>`): cinco pedidos al abrir la ficha, una escritura como mucho al día por símbolo. Si falla una parte se muestran las demás. Sin `FINNHUB_API_KEY` la ficha muestra cómo prenderlo; divisas y cripto no tienen esta sección, y los ETF casi no traen datos.
- **El juego del grupo** (`/#juego`; desde el 9 nov sin pestaña: se entra por el enlace del pie, porque el grupo casi no lo usaba): lo que se juega en grupo, aparte del panel de mercados. Lo principal es la **liga de acciones**: va arriba y a todo el ancho, con quién lidera la temporada, tu puesto, cuántos cierres quedan y la **carrera** de la quincena (una línea por persona: la tuya en cian, la de quien lidera en blanco y las demás en gris, hasta la meta), el ranking y los **campeones** de las temporadas anteriores. Abajo, tu cartera (con una barra de en qué está, lo que tienes en cola y lo que te queda) y **Comprar** en dos pasos: qué (con los nombres de los accesos rápidos; se puede escribir «oro» o «apple») y cuánto (con montos rápidos y lo que te queda después de las compras en cola). Para quien no entró hay un botón grande que abre un **tutorial aparte, paso a paso** (una ventana; en el celular, a pantalla completa): su nombre si falta, crear la cuenta gratis de Twelve Data, copiar la clave y pegarla. El enlace **`/#liga`** abre el juego con el tutorial (es el que se manda al grupo con «invitar al grupo»). Ya no hay aviso de la liga en las hojas ni contador de pendientes.
- **Pronósticos del grupo** (`lib/forecasts.ts` y `services/forecasts.ts`, en la hoja «Juego»): un juego sin plata con datos públicos, así que juegan el dueño y los amigos.
  - **Preguntas:** salen solas del calendario: cada decisión de tasa del BCRP y de la Fed (sube, mantiene o baja), cada dato de inflación a 12 meses del INEI (Lima) y del BLS (EE. UU., con un decimal), más el dólar interbancario del BCRP (venta) al cierre de cada mes. Se abren 45 días antes y se cierran a la medianoche de Lima anterior al anuncio; el dólar, una semana antes de su último día hábil. Lo que cerró antes del 23 oct 2026 (`GAME_START`) no cuenta.
  - **Puntos:** hasta 10 por pregunta. Acertar la decisión da 10; en los números, 10 menos 1 por cada 0,05 pp de error en la inflación o por cada medio céntimo en el dólar. El ranking suma todo lo resuelto.
  - **Reglas de juego:** cada uno elige un nombre para el ranking (sin repetir); el jugador es el hash de su correo de Access, que no se guarda ni se muestra. Lo que puso cada uno se ve recién al cierre, junto con el consenso (cuántos eligieron cada opción o la mediana).
  - **Resultados:** los calcula la tarea programada con las cachés de Perú y EE. UU.: la tasa del BCRP día por día, el rango objetivo de la Fed (`DFEDTARU`/`DFEDTARL` de FRED), la inflación de Lima, el IPC de EE. UU. y el dólar.
  - **KV:** cada pronóstico es una clave propia con el valor en la metadata (`pron:f:<pregunta>:<jugador>`), igual que cada nombre (`pron:p:<jugador>`), así dos amigos que juegan a la vez no se pisan; un solo `list` trae todo. Los resultados van en `pron-results` y solo los escribe la tarea programada.
- **Juegos que no son de pronosticar** (hoja «Juego», `src/game/minijuegos.ts`), con datos públicos del BCRP y de FRED (`game/series.ts`, de las mismas cachés del panel) o sin datos:
  - **Gráfico del día** (`game/grafico.ts`): un gráfico sin nombre ni escala de una serie de Rueda y cuatro opciones; una respuesta por día y racha de días seguidos acertados. La serie sale de la fecha (semilla) y queda guardada todo el día; la respuesta no sale del servidor hasta que contestas.
  - **2/3 del promedio** (`game/dos-tercios.ts`): cada semana, un número del 0 al 100; gana quien quede más cerca de 2/3 del promedio. Se ve lo de cada uno al cierre (lunes 00:00 de Lima), y se cuentan las victorias.
  - **Liga de acciones** (`game/acciones.ts`): cada uno simula una cartera con acciones y ETF de verdad de EE. UU. (las de Hapi), con US$ 10 000 de mentira, y compite por **temporadas de quincena**: del 1 al 15 y del 16 a fin de mes (fechas de sesión de NY), contra el valor al último cierre antes de que empiece. La cartera sigue igual de una temporada a otra.
    - **Campeones:** al terminar cada temporada, la tarea programada guarda el resultado de todos (`ls:<año-mes-1|2>` en el Durable Object) cuando ya están valorizados los que juegan (o a los 3 días, si a alguien le falla la clave). El panel muestra el podio de cada temporada y los trofeos de cada uno.
    - **Carrera:** el rendimiento de cada uno al cierre de cada sesión de la temporada (solo porcentajes, como el ranking).
    - **Precios:** con la clave gratis de Twelve Data de cada jugador, porque la licencia gratis no permite mostrarles a otros los datos de la clave de Rueda. Cada uno ve sus precios; entre todos solo se comparan porcentajes y qué acciones tiene cada uno. El dueño juega con la clave de Rueda.
    - **Entrar:** tres pasos en la tarjeta, con los enlaces a twelvedata.com/register (se puede entrar con Google) y a la página de la clave; se pega y Rueda la prueba con el precio del SPY. Las claves se guardan cifradas (`lib/secretbox.ts`: AES-GCM con una llave derivada de `LOGIN_LINK_SECRET`).
    - **Órdenes:** se cumplen al cierre de Nueva York (antes del cierre, el de hoy; después, el siguiente); para comprar, el símbolo se valida con la clave de quien compra (que exista y cotice en dólares).
    - **Cierre:** la tarea programada (cada 10 minutos) trae, después de cada cierre, los cierres que faltan de cada cartera con la clave de su dueño, de a 8 símbolos por pasada (4 con la de Rueda, que comparte con el panel), cumple las órdenes y guarda el valor del día.
- **Los juegos viven en un Durable Object** con SQLite (`game/juego-do.ts`, binding `JUEGO`, gratis): una sola instancia («grupo») que atiende los pedidos de a uno, así dos órdenes al mismo tiempo no se pisan. Los errores vuelven como datos (`reply`), porque por RPC no conservan su clase. El mercado de predicciones (Sí o No con fichas) estuvo publicado el 2 nov y se quitó ese mismo día, a pedido del usuario.
- **Expectativas de los analistas** (público): en Perú, la inflación, el PBI y el dólar que esperan analistas y empresas a 12 meses según la encuesta mensual del BCRP, frente al mes anterior. Las tarjetas del juego de inflación de Lima y del dólar las muestran junto al último dato.
- **Curva de rendimientos** (público, `/api/curve`): en EE. UU., la curva del Tesoro de 1 mes a 30 años de hoy, de hace un mes y de hace un año (FRED, 11 series guardadas juntas 6 h en `curve`), y la diferencia 10 años − 2 años del último año: si es negativa, la curva está invertida. El BCRP solo publica el bono peruano a 10 años, que ya está en «Más del Perú».
- **La ficha al día (9 nov, primera fase del rumbo nuevo: «una herramienta completa para tomar las decisiones de inversión más informadas posibles»).** Todo con datos públicos de la SEC, así que lo ven todos:
  - **Trimestres y últimos 12 meses** (`lib/quarters.ts`): los resultados suman los informes trimestrales (10-Q). Arriba van los últimos 12 meses y el último trimestre; el gráfico y la tabla, por año o por trimestre. Antes todo salía del informe anual, que puede tener hasta un año. Las que presentan 20-F (Buenaventura, Credicorp) siguen anuales: la SEC no tiene sus trimestres.
  - **Ratios y DCF al día:** usan los flujos de los últimos 12 meses y el balance del último 10-Q (`fundamentals.latest`), y dicen con qué periodo se calcularon.
  - **Calidad del negocio** (`services/quality.ts`, `/api/quality`): rendimiento del capital (ROIC), margen bruto, si la empresa recompra o emite acciones, dividendos y recompras, y el puntaje de Piotroski con sus nueve señales explicadas. Se guarda 7 días en `secq:<símbolo>`.
  - **Reportes a la SEC** (`services/filings.ts`, `/api/filings`): informes anuales y trimestrales, hechos (8-K, con su tema en castellano) y la junta, con enlace al documento, más cuántos avisos de compras y ventas de directivos hubo. Se guarda 12 horas en `secf:<símbolo>`.
  - **Sin clave:** todo eso está también en «Resultados de empresas», menos lo que necesita un precio.
- **Resultados de empresas** (público, `services/financials.ts`, lector en `lib/sec.ts`, `/api/financials?symbol=`): ingresos, utilidad operativa y utilidad neta de hasta 12 años fiscales de cualquier empresa que reporte a la SEC (10-K de EE. UU.; 20-F o 40-F de extranjeras como Southern Copper, Buenaventura o Credicorp), con margen neto, cambio frente al año anterior y crecimiento compuesto de los ingresos. Cada línea junta varios conceptos XBRL año por año (las empresas cambian de nombre contable con los años) y, si no hay US GAAP recientes, se leen los de NIIF. Hasta 11 pedidos a la SEC por símbolo (de a 6 a la vez: pide no pasar de 10 por segundo), guardados 7 días en `sec:<símbolo>`, también cuando la SEC no tiene la empresa (ETF). Una sección para todos con cualquier símbolo y un bloque plegable en la ficha del dueño.
- **Encabezado «Rueda»:** logo de rueda (también `icon.svg`), estado «Rueda abierta / cerrada» según el horario de la NYSE (lo da `/api/status`, sin usar Twelve Data) y una cinta de precios. En la cinta, el dueño ve su lista con los precios guardados, sin gastar créditos; todos ven el dólar, el cobre, el oro y la BVL del BCRP, y el bono a 10 años de FRED. Un botón ▶/⏸ al inicio la mueve o la detiene (se recuerda en el navegador); sin elegir, sigue lo que pide el sistema: con «reducir movimiento» o los efectos de animación de Windows apagados, arranca quieta.
- **App instalable** (sin tienda de apps): `public/manifest.webmanifest`, los íconos de `public/icons/` (los genera `npm run icons` con el dibujo de `icon.svg`) y un service worker mínimo (`public/sw.js`) que solo muestra un aviso sin conexión: no guarda nada y, con conexión, no toca ningún pedido, así nunca se mete en el ingreso de Access. El botón «Instalar app» de la barra abre el diálogo de Chrome o Edge cuando lo ofrecen y, si no, los pasos de cada equipo (iPhone y iPad: Compartir → «Agregar a inicio»; Android: menú → «Instalar app»; Mac: Safari → Archivo → «Agregar al Dock»). Abierta como app no aparece. En iPhone y iPad la app instalada no comparte la sesión ni lo guardado con Safari: la primera vez se entra con el correo y el código, y la frase de Hapi se escribe de nuevo.
- **Mi cuenta Hapi** (cada uno la suya, **cifrada en su navegador**; `public/hapi-core.js`, `public/hapi-crypto.js`, `public/hapi-statement.js`): Hapi, el bróker que usa el grupo, no tiene API.
  - **Cifrado:** la cuenta se cifra con una frase que solo sabe cada uno (PBKDF2-SHA-256 de 600.000 vueltas → AES-GCM de 256 bits, con Web Crypto). El servidor (`services/hapi.ts`) solo guarda y devuelve texto ilegible en `hapi:<jugador>`: ni el dueño de la app puede leer la cuenta de otro, y sin la frase no hay recuperación. Cada equipo puede recordar la clave (IndexedDB, como clave no exportable). Si dos equipos guardan a la vez, el segundo recibe 409 y recarga.
  - **Estado de cuenta en PDF:** el estado mensual de Hapi (lo emite Apex Clearing) se lee en el navegador con pdf.js (copia en `public/vendor/pdfjs`, versión 4.10.38 legacy: funciona desde Safari 16.4; las 5 y 6 piden Safari 18) y nunca se sube. Se toman el periodo, el valor total, las posiciones y los movimientos (dividendos con su retención, compras, ventas, depósitos); el nombre, la dirección y el número de cuenta no se leen. La primera importación arma un saldo inicial al cierre del mes; las siguientes agregan lo que no esté anotado (lo anterior al saldo inicial no se repite). Hay vista previa antes de agregar. Cada importación guarda, cifrados en la cuenta, los precios de cierre de las posiciones: con ellos se valoriza la cuenta de quien no recibe precios en vivo (los amigos), hasta que importe el estado siguiente.
  - **A mano y cálculos:** compras, ventas, dividendos, depósitos y retiros con las comisiones de Hapi de 2026 si no se escribe el costo (US$ 0,10 por orden de acciones enteras, 0,15 por fracciones, 0,05 con Prime; en ventas, SEC y FINRA; depósito en soles US$ 1,99, retiro US$ 4,99) y la retención de 30 % de los dividendos. Costo promedio con comisiones, ganancia realizada, dividendos, costos, efectivo y rendimiento en US$ y en soles. El precio de cada posición sale, en este orden, de los precios en vivo (solo el dueño: `/api/hapi/market`, con lo ya guardado; su navegador manda sus símbolos y el de los demás, nada), de los del último estado de cuenta (marcados con *) o, si no hay, de lo pagado (†, sin ganancia).
  - La ficha y «Resultados de empresas» enlazan a la página pública de cada acción en Hapi (Hapi no tiene enlaces que abran su app). Al pie de la página va el commit publicado, para que cualquiera revise el código que corre en su navegador.
- **Cartera simulada** (solo el dueño, `services/portfolio.ts`): compras y ventas con fecha, cantidad y precio guardadas en KV (`portfolio`). Si no se escribe el precio, se usa el cierre de ese día; si la fecha es hoy, el precio guardado de la lista.
  - Se valoriza con los precios ya guardados, así que no gasta créditos.
  - Usa costo promedio y muestra los totales en US$ y en soles (con el USD/PEN de la lista o el dólar del BCRP), sin dividendos ni comisiones.
  - Se compara con haber hecho las mismas compras y ventas en el SPY: cada compra pone esa plata en el SPY y cada venta saca la parte proporcional.
  - Solo entran los símbolos de la lista que cotizan en dólares (USD/PEN no). No deja vender más de lo que había en esa fecha ni borrar una compra que respalda una venta posterior.
- **Rayos X de la cartera** (solo el dueño, `services/xray.ts`, `/api/portfolio/xray`): de qué está hecha la cartera simulada (por posición, sector y país, con el perfil de Finnhub; ETF y cripto aparte), su concentración (la mayor posición, las 3 mayores y las «posiciones efectivas», 1 / Σ peso²) y su riesgo del último año con los pesos de hoy: volatilidad anual, beta frente al SPY, peor caída y correlación entre posiciones. Usa solo lo guardado: no gasta créditos.
- **Notas por factores A–F** (solo el dueño, `services/factors.ts`, `/api/company/factors`): en la ficha, valor (PER, precio/valor contable, precio/ventas: más barato, mejor), crecimiento, rentabilidad, impulso (26 y 52 semanas) y dividendo frente a las comparables de Finnhub. Cada indicador da un percentil dentro del grupo y la nota del factor es el promedio (A desde 80, B desde 60, C desde 40, D desde 20). Con menos de 3 empresas con el dato no se califica; un PER negativo no cuenta como barato. Los indicadores de las comparables se guardan 24 h en `factors:<símbolo>`.
- **Noticias** (`services/news.ts`, lector en `lib/rss.ts`): titulares de RSS públicos, gratis y sin claves. Se muestran titular, medio, hora y enlace, nunca la nota completa.
  - **Generales:** Gestión (economía), Bloomberg Línea (mercados), WSJ, MarketWatch, CNBC y Bloomberg. Se guardan juntas en KV (`news`) cada 30 minutos, unas 48 escrituras al día. Si una fuente falla, se muestran las demás. Son públicas: las ven también los amigos.
  - **Por acción:** en la ficha, titulares de Yahoo Finance (por símbolo) y de Google News (por nombre, en español). Se piden al abrirla y no se guardan.
  - **Por qué se leen de a poco:** Gestión y Bloomberg Línea mandan la nota completa en cada ítem y pesan ~1 MB. El lector lee el stream y corta apenas tiene los primeros titulares, para respetar el límite de procesador del plan gratis (10 ms por pedido).
- **Resumen del día** (público, `services/summary.ts`, `/api/resumen`): un título y 2 o 3 frases sobre lo de ayer y lo que viene hoy, arriba del panel. Corto a propósito: las cifras ya están en la cinta.
  - **Quién lo escribe:** Claude, cada mañana a las 7:00 (hora de Lima), con una tarea programada del dueño en la nube de Anthropic (incluida en su plan Max). La tarea usa el conector: lee `noticias`, `peru_bcrp`, `eeuu_fred` y `calendario`, y publica con `publicar_resumen`. Para el resumen el Worker no llama a ninguna IA: usar la cuenta de Max desde un programa propio va contra los términos de Claude, y con la tarea programada no cuesta nada.
  - **Qué valida el servidor:** largos (título de 10 a 100 caracteres, texto de 60 a 450), sin Markdown ni caracteres de control, y enlaces solo de los medios de las noticias o de fuentes oficiales (BCRP, INEI, SMV, Fed, BLS, FRED, SEC). Si el enlace está en la caché de noticias, el titular y el medio salen de ahí. La fecha la pone el servidor (hoy en Lima).
  - **KV:** los últimos 7 días en un solo registro (`resumen`): una escritura por resumen.
  - **Panel:** el titular y el texto; debajo, en una sola línea, las fuentes, los días anteriores y «Profundiza en Claude» (abre claude.ai con la pregunta escrita, con la cuenta de quien lo usa). Sin resumen guardado, la sección no aparece.
- **Hojas por tema (5 nov, «que la UI sea lo más fácil de usar posible, en PC y celular»):** el panel se partió en «Hoy» (resumen, noticias, agenda y Polymarket), «Acciones» (tu lista, la ficha, comparar, SEC y P/S), «Mercados» (termómetro, materias primas, cripto, Perú y EE. UU.) y, desde el 9 nov, «Cartera» (tu cuenta Hapi y, para el dueño, la cartera simulada) en lugar de «Juego». La hoja va en la dirección (`#acciones`, `#mercados`, `#cartera`) y se recuerda en el equipo, cada una con hasta dónde bajaste. En el celular, cada hoja mide de 5 a 8 pantallas, contra unas 17 del panel entero.
  - **«Hoy» arriba:** «Tu día» (S&P 500, dólar, cobre y bitcoin en grande; cada uno abre lo suyo) y «Tu lista» (las tres que más se movieron). En «Hoy» no va la cinta.
  - **La ficha:** el precio en grande, el selector de periodos, el gráfico y lo largo en pestañas (Resumen, Valor, Empresa y Noticias).
  - **Celular:** una barra fija arriba (logo, ↻, ↓ y la lupa, con la hora y «Actualizado» en chico) y las hojas abajo, como en una app. La ficha se abre a pantalla completa, con el gráfico apenas después de los rangos; «← Volver» y el botón atrás del teléfono dejan la hoja donde estaba.
  - **Botones grandes:** en el celular y en pantallas táctiles, unos 40 px de alto (rangos, filtros, «?», campos).
  - **Secciones plegables:** tocar el título de una sección la pliega, y queda así en ese equipo.
- **Columnas (29 oct), como Google Finance, para bajar menos:** en cada hoja, las secciones van en tres columnas en `index.html` (`.cols.sheet`).
  - **Computadora (desde 1280 px):** izquierda, centro y derecha. Por ejemplo, en «Acciones»: tus listas | la ficha, Comparar, cartera y Hapi | resultados de la SEC y P/S. Una columna sin nada a la vista se cierra.
  - **Tablet (900–1279 px):** lo principal y una columna al costado. Desde 1279 px hacia abajo, ↻ y ↓ van sin texto y la hora sin «Lima», para que la barra entre en una fila.
  - **Celular:** una sola columna por hoja, en el orden de `styles.css` (`order`).
  - **Cada sección mide su propio ancho** (container queries): en una columna angosta, la lista y el calendario se ven como en el celular.
  - **Calendario y pronósticos** muestran primero lo más cercano (6 eventos, 3 preguntas) y el resto con «Ver más».
- **Estilo «A · Limpio» (5 nov, elegido entre tres maquetas):**
  - **Letra:** títulos, etiquetas y botones en IBM Plex Sans y en letra normal; números, precios y símbolos en IBM Plex Mono. Base de 15 px y nada por debajo de 12 px.
  - **Tarjetas y color:** tarjetas sin bordes, separadas por el fondo. El cian queda para lo que se toca, la marca y los gráficos.
  - Las explicaciones de uso van en un «?» por sección (`<details class="help">`) en vez de quedar siempre a la vista.
- **Cartera en los gráficos y señales:** la ficha marca tus compras (▲) y ventas (▼) de la cartera simulada a su precio, y el tooltip las detalla. En la lista, junto al nombre, se ve si el último cierre está sobre o bajo su media de 200 días y, solo en zona extrema (70 o más, 30 o menos), el RSI. Sale del `latest` que `/api/history` devuelve siempre.
- **Medir entre dos días:** en cualquier gráfico interactivo, arrastrar con el mouse (en el celular, dos dedos; con el teclado, Mayús + flechas) muestra las fechas, la duración y la variación entre ambos días: en % y en precio en la ficha, por símbolo en Comparar y en puntos porcentuales en las tasas. Queda fija hasta un clic fuera o Esc.
- **Colores de los gráficos con varias líneas:** `--s1` a `--s4` en `styles.css` (cian, magenta, violeta, amarillo), validados para daltonismo sobre el fondo del panel. Cada símbolo conserva su color mientras está elegido. Las líneas solas usan el cian de marca.
- **Lista de seguimiento:** hasta 8 símbolos (8 créditos por minuto del plan gratis).
- **Lista diaria** (`services/eod.ts`, solo el dueño): hasta 20 símbolos más, sin precio en vivo, con el cierre de cada día, la variación, el minigráfico de 1 año (un punto por semana) y el rendimiento de 1 año. Al tocar uno se abre su ficha, que funciona igual que con la lista principal (historial, indicadores, empresa, noticias y resultados).
  - Una tarea programada (`triggers` en `wrangler.jsonc`, cada 10 minutos) pide los cierres que faltan: en acciones, el del día 30 minutos después del cierre de Nueva York; en cripto y divisas, el del día anterior. Como mucho 5 por ejecución (8 créditos por minuto), 1 crédito por símbolo al día, y cada símbolo se pide una sola vez por sesión aunque no haya cotizado.
  - El panel lee un solo registro resumido (`eod` en KV) en vez de 20 historiales; la lista se guarda en `watchlist-eod`. Al guardarla, los símbolos nuevos (hasta 4) se piden en el momento.
  - Un símbolo no puede estar en las dos listas.

## Quién ve qué

| Rol | Quién | Qué ve |
|---|---|---|
| Dueño | Los correos de `OWNER_EMAILS` | Todo: precios, historial, comparación, cartera simulada y lista (Twelve Data), resultados y datos de empresas (Finnhub), resultados anuales (SEC), Perú y EE. UU., y su cuenta de Hapi a precios de mercado |
| Amigo | Los correos de «Personas» (la lista que maneja el dueño en el panel) | Datos públicos: Perú (BCRP) y EE. UU. (FRED), resultados anuales de empresas (SEC), noticias generales, el resumen del día y el calendario. Juegan a todo lo de la hoja «Juego» y tienen su propia cuenta de Hapi (sin precios de mercado) |
| Amigo con su clave | Un amigo que conectó su clave gratis de Twelve Data (la misma de la liga) | Además, **lo suyo**: su lista de seguimiento con precios, la ficha (5 años, indicadores, velas y noticias por acción), comparar y el termómetro, todo con su clave y su caché (`game/panel.ts`) |

La licencia gratis de Twelve Data no permite mostrar sus datos a otras personas ni compartir la clave (§2.2 y §2.3 de sus [términos](https://twelvedata.com/terms)). Por eso el servidor responde **403** a los amigos en `/api/quotes`, `/api/history`, `/api/compare`, `/api/portfolio`, `/api/practica`, `/api/news/symbol`, `/api/company`, `/api/eod` y `/api/watchlist`, y el conector solo les ofrece las herramientas de datos públicos (`peru_bcrp`, `eeuu_fred`, `resultados_anuales`, `noticias` generales y `calendario`); no es solo un ocultamiento en pantalla. Si `OWNER_EMAILS` está vacío, nadie ve los precios (falla cerrado). Con Finnhub pasa lo mismo: `/api/calendar` y la herramienta `calendario` solo suman los resultados de empresas cuando quien pide es el dueño.

**Precios con la clave de cada uno** (`game/panel.ts`): si un amigo conectó su propia clave, `/api/watchlist`, `/api/quotes`, `/api/history`, `/api/compare`, `/api/thermometer`, `/api/news/symbol` y `/api/lookup` (el buscador) dejan de responderle 403. Las atiende el Durable Object del juego, donde está su clave cifrada, que no sale de ahí. Todo va con **su** clave y **su** caché (prefijo `pn:<pid>:`: lista, precios, historiales de 5 años y créditos, con el mismo freno de 600), y nadie ve lo que trajo la clave de otro. Va en el Durable Object y no en la KV porque el plan gratis le da 100.000 escrituras al día, contra 1.000 de la KV para toda la cuenta. Si quita la clave, se borra lo que trajo; su lista queda. Finnhub, la lista diaria y la cartera siguen siendo solo del dueño.

**Agregar a alguien** (sección «Personas», solo el dueño, `services/people.ts`): escribes su correo y Rueda lo guarda en su lista (KV `personas`) y lo copia a Cloudflare Access, que le manda un código por correo para entrar (*One-time PIN*). «Invitar» copia el mensaje con el enlace (en el celular abre «Compartir»), y × lo quita: deja de entrar en un minuto, aunque su sesión de Access siga abierta.
- **Copia a Access** (`lib/access-api.ts`): con el secreto `ACCESS_API_TOKEN` (token de Cloudflare con un solo permiso, «Access: Apps and Policies → Edit», en la cuenta de Rueda). Rueda busca la app por su AUD y reescribe solo las reglas *Emails* de una política: la que se llama «Personas de Rueda» o, si no hay, la única que deja entrar por correo. Deja ahí exactamente tu correo y los de la lista; las demás reglas y ajustes de la política quedan igual. Sin token, la lista funciona igual en Rueda y el panel recuerda agregar cada correo también en Access.
- **Segunda capa:** Rueda revisa su propia lista en cada pedido, así que si la regla de Access quedara abierta por error, igual no entra nadie de afuera.
- **Antes** la lista era el secreto `ALLOWED_EMAILS`: Rueda lo usa solo mientras su lista no exista, y el primer cambio lo pasa a KV. Después se puede borrar.

Los amigos ven una bienvenida con lo que pueden hacer y, al pie, los términos y la privacidad (`/terminos.html`), que piden los términos de la API de FRED para apps con otros usuarios.

## API

Todas las rutas exigen sesión de Cloudflare Access. Las marcadas con 🔒 son solo para el dueño.

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/status` | Tu rol. Al dueño además: si cada secreto está cargado y con formato correcto (sin mostrar valores) y créditos usados hoy |
| GET / PUT | `/api/watchlist` 🔒 | Lee o guarda la lista (`{"symbols": ["BAP", "USD/PEN"]}`) |
| GET / PUT | `/api/eod` 🔒 | Lista diaria: cierres guardados (no gasta créditos) o guardar la lista (`{"symbols": ["NVDA"]}`; pide ya los nuevos, hasta 4) |
| GET | `/api/quotes` 🔒 | Precios de la lista (`?refresh=1` = botón «Actualizar») y estado de la bolsa |
| GET | `/api/search?q=credicorp` | Sugerencias del buscador (SEC, públicas): `{q, results: [{symbol, name, cik}]}`, hasta 8. Vacío para divisas y cripto |
| GET | `/api/lookup?symbol=AAPL` 🔒 | Abre la ficha de una acción que no está en tus listas: la anota (si es nueva hoy, cuenta para el tope de 20) y trae su precio (1 crédito; con la bolsa cerrada, una vez por sesión). `quote: null` y `error` si Twelve Data no la tiene; 429 con `code: daily_limit` al llegar al tope. Sin `symbol`, `{used, max, today}`. Los amigos, con su clave |
| GET | `/api/history?symbol=BAP&range=1A` 🔒 | Cierres diarios del rango (1M, 3M, 6M, YTD, 1A, 3A, 5A) y sus estadísticas. Con `&ind=1`, también MM50, MM200, Bollinger, RSI 14 y MACD, y apertura, máximo, mínimo y volumen (`bars`), alineados con los cierres |
| GET | `/api/compare?symbols=BAP,SPY&range=1A` 🔒 | De 2 a 4 símbolos de la lista: días en común, cierres, base 100, estadísticas y matriz de correlación |
| GET | `/api/portfolio` 🔒 | Cartera simulada valorizada: operaciones, posiciones, totales en US$ y soles, y comparación con el SPY |
| POST / DELETE | `/api/portfolio` 🔒 | Agrega una operación (`{"date", "symbol", "side": "buy"\|"sell", "qty", "price"?}`) o borra una (`?id=…`); responde la cartera valorizada |
| GET | `/api/company?symbol=BAP` 🔒 | Datos de la empresa (Finnhub): perfil, indicadores, analistas, sorpresas del BPA y comparables. `enabled: false` sin clave; `applicable: false` para divisas y cripto |
| GET | `/api/practica` 🔒 | Práctica simulada: la cartera de base, hasta qué rueda debería haber datos y las velas del universo de las reglas (`groups`); las cuentas las hace el panel |
| POST / DELETE | `/api/practica` 🔒 | Guarda la cartera de base (`{"base": {"VTI": 1.2}, "cash": 0, "start"?}`) o deja de practicar |
| POST | `/api/practica/traer` 🔒 | Trae ya los cierres que falten: una pasada, como la de la tarea programada |
| GET | `/api/portfolio/xray` 🔒 | Rayos X de la cartera simulada: composición, concentración y riesgo con los pesos de hoy |
| GET | `/api/company/factors?symbol=BAP` 🔒 | Notas por factores A–F frente a las comparables de Finnhub, con el detalle de cada indicador |
| GET | `/api/news` | Titulares generales (todas las fuentes, guardados 30 min), con su grupo: `latam`, `eeuu` o `global` |
| GET | `/api/news/symbol?symbol=BAP` 🔒 | Titulares de un símbolo de las listas o abierto con el buscador (Yahoo Finance y Google News), sin guardar |
| GET | `/api/resumen` | Resumen del día y los anteriores (hasta 7), del más nuevo al más viejo. Lo publica la tarea programada del dueño con `publicar_resumen` |
| GET | `/api/peru` | Dólar interbancario, tasa de referencia e inflación (BCRP) |
| GET | `/api/thermometer` | Termómetro del S&P 500 (SPY, últimas 500 sesiones): volatilidad de 20 días y su tercio, día normal, distancia al máximo, racha y días extremos (solo el dueño) |
| GET | `/api/peru-markets` | Materias primas (cobre, oro, plata, zinc y petróleo WTI), reservas internacionales, índice de la BVL, bonos a 10 años y riesgo país aproximado: un año diario, último dato y variaciones a 1 y 12 meses (BCRP) |
| GET / POST | `/api/forecasts` | Pronósticos del grupo: preguntas, lo propio, lo de los demás desde el cierre, resultados y ranking. POST `{"questionId", "value"}` guarda o cambia un pronóstico (pide nombre) |
| PUT | `/api/forecasts/name` | Nombre para el ranking (`{"alias": "Fabri"}`), de 2 a 20 caracteres y sin repetir |
| GET | `/api/games` | Gráfico del día, 2/3 del promedio y liga de acciones: lo que ve quien pide |
| POST | `/api/games/grafico` | Responde el gráfico del día (`{"option"}`), una vez por día |
| POST | `/api/games/dos-tercios` | Elige o cambia el número de la semana (`{"value"}`, entero del 0 al 100) |
| POST | `/api/games/liga` | Liga de acciones: `{"action": "conectar", "key"}` (clave de Twelve Data), `{"action": "desconectar"}`, `{"action": "entrar"}` (el dueño, con la clave de Rueda), `{"action": "comprar", "symbol", "usd"}`, `{"action": "vender", "symbol", "usd"?}` (sin `usd`, todo) o `{"action": "cancelar", "cancel": id}` |
| GET | `/api/calendar?days=120` | Próximos eventos del calendario económico (`loaded: false` mientras no haya fechas cargadas). Al dueño, además, los resultados de su lista (eventos `empresa` y `companies`: estado, último resultado del mes y notas) |
| GET | `/api/curve` | Curva del Tesoro de EE. UU. (hoy, hace un mes y hace un año) y la diferencia 10 años − 2 años (FRED) |
| GET / PUT / DELETE | `/api/hapi` | La cuenta de Hapi de quien pide, cifrada (`{blob, version, legacy}`). PUT `{"blob", "base"}` guarda (409 si otro equipo guardó antes); DELETE la borra |
| GET | `/api/hapi/market?symbols=VOO,SCCO` | Para valorizar la cuenta: precios guardados (solo el dueño; `null` para los demás) y el dólar del BCRP |
| GET / POST / DELETE | `/api/people` 🔒 | «Personas»: la lista, si todavía sale de `ALLOWED_EMAILS` y cómo quedó la última copia a Access. POST `{"email"}` agrega y DELETE `{"email"}` quita (el correo va en el cuerpo, no en la URL); cada cambio se copia a Access |
| POST | `/api/people/sync` 🔒 | Vuelve a copiar la lista a Access (después de cargar el token o si falló la última vez) |
| GET | `/api/financials?symbol=SCCO` | Resultados anuales de cualquier acción que reporte a la SEC: ingresos, utilidad operativa y utilidad neta por año fiscal (`cik: null` si la SEC no la tiene). También las acciones en circulación de cada portada (`shares`), si es emisor extranjero (`foreign`) y las acciones por ADR (`adrRatio`): con eso el panel calcula el P/S |
| GET | `/api/fundamentals?symbol=SCCO` | Para los ratios y el DCF: flujo operativo, inversión en activo fijo, depreciación, caja, deuda, patrimonio y activos de cada año fiscal (SEC, públicos). En `latest`, lo más nuevo: los flujos de los últimos 12 meses y el balance del último trimestre |
| GET | `/api/quality?symbol=SCCO` | Calidad del negocio con los informes anuales de la SEC (públicos): ROIC, margen bruto, dividendos, recompras y acciones de cada año, y el puntaje de Piotroski |
| GET | `/api/filings?symbol=SCCO` | Lo que la empresa presentó a la SEC (la lista pública de EDGAR): informes, hechos y la junta, con enlace al documento, y cuántos avisos de directivos hubo |
| GET | `/api/ia` | Claude dentro de Rueda: si está encendido, los topes por día, lo usado hoy por quien pregunta y, para el dueño, el gasto del mes. `on: false` sin `ANTHROPIC_API_KEY` |
| GET | `/api/ia/reporte?id=…` | El resumen ya guardado de un reporte de la SEC (o `null`): no gasta |
| POST | `/api/ia/reporte` | `{symbol, id}`: Claude lee ese reporte de la lista de la empresa y lo resume. La respuesta va por líneas (JSON) y la última trae `ok` o `error` |
| POST | `/api/ia/ficha` | `{symbol, hechos: [{k, v}]}`: explica los números de una ficha |
| POST | `/api/ia/pregunta` | `{pregunta}`: responde con los datos públicos del panel |
| GET | `/api/intraday?symbol=SCCO&range=1D` | Velas dentro del día para los rangos `1D` y `5D` de la ficha (Twelve Data, 1 crédito por pedido): `points`, `bars`, `interval` y `prevClose` |
| GET | `/api/crypto` | Cripto (CoinGecko): bitcoin, ether, solana y XRP, un año diario, variación en 24 h, 1 y 12 meses. `enabled: false` sin `COINGECKO_API_KEY` |
| GET | `/api/cot` | Posición de los fondos (CFTC, dominio público): cobre, oro, plata y WTI, con el neto como parte de los contratos abiertos, la semana anterior, dónde queda frente al año y las 52 semanas |
| GET | `/api/polymarket` | Lo que espera el mercado (Polymarket): los fijados por el dueño y los eventos de cada tema, con sus opciones, probabilidades y cambio en 24 horas |
| POST / DELETE | `/api/polymarket/pins` 🔒 | Fija un evento (`{"url": "https://polymarket.com/event/…"}`) o lo quita (`{"slug"}`) |
| GET | `/api/smv` | Hechos de importancia de la SMV de los últimos 14 días (sin los avisos de información financiera vacíos). Con `?symbol=BVN`, los de esa empresa en 60 días (BAP, BVN, SCCO, CPAC e IFS) |
| GET | `/api/usa` | Bono a 10 años, tasa de la Fed e inflación (FRED) |
| GET | `/conector/identidad?state=…` 🔒 | Paso del login del conector: firma tu correo y vuelve a `mercados-mcp` |

## Conector de Claude (MCP)

Vive en un **Worker aparte, `mercados-mcp`** (`src/mcp-worker.ts`, `wrangler.mcp.jsonc`), en `https://mercados-mcp.mercados.workers.dev/mcp`: un servidor MCP remoto (Streamable HTTP, sin estado; SDK `@modelcontextprotocol/server`) para usar Mercados desde claude.ai, el celular o Claude Code. Herramientas, todas de solo lectura menos `publicar_resumen`:

| Herramienta | Qué devuelve |
|---|---|
| `precios` | Precios de la lista de seguimiento (todos o los símbolos pedidos) |
| `valorar_ps` | P/S (capitalización ÷ ventas del último año fiscal) de una acción y de hasta 3 comparables, con la mediana de los comparables, el precio implícito (a esa mediana o a `ps_objetivo`) y el P/S de cada cierre fiscal. Ventas y acciones de la SEC, dólar del BCRP, precios de la caché del panel o pasados en `precios` (solo el dueño) |
| `historial` | Cierres de un símbolo de la lista en el rango pedido (hasta 5 años), sus estadísticas y los indicadores técnicos del último cierre (medias, RSI, Bollinger, MACD y volumen) |
| `comparar` | De 2 a 4 símbolos de la lista: rendimiento, volatilidad, mayor caída, correlación y base 100 al cierre de cada mes |
| `cartera` | La cartera simulada valorizada: posiciones, ganancia, totales en US$ y soles y comparación con el SPY (solo lectura) |
| `empresa` | Datos de una acción de la lista (Finnhub): perfil, capitalización, PER, márgenes, ROE, beta, dividendo, analistas, sorpresas del BPA, comparables y notas por factores A–F |
| `lista_diaria` | Cierres guardados de la lista diaria: último cierre, fecha, variación y rendimiento de 1 año. Sus símbolos también sirven en `historial`, `comparar`, `empresa` y `noticias` |
| `pronosticos` | El juego de pronósticos del grupo: preguntas abiertas (con el pronóstico propio), cerradas, resueltas con puntos y ranking. Solo lectura |
| `noticias` | Titulares generales por grupo y, para el dueño, los de un símbolo de la lista, con medio, hora, enlace y resumen corto |
| `peru_bcrp` | Dólar interbancario, tasa de referencia, inflación de Lima y, en `mercados`, materias primas (cobre, oro, plata, zinc y petróleo WTI), reservas, BVL, bonos y riesgo país con sus variaciones y cierres mensuales (BCRP) |
| `calendario` | Próximas decisiones de tasas (BCRP, Fed) y publicaciones de inflación (INEI, BLS). Para el dueño, también los resultados de su lista (Finnhub): fecha, momento, BPA e ingresos esperados y el último resultado del mes con la sorpresa. Con `publico: true`, solo las fechas oficiales (lo usa la tarea del resumen del día, que ven los amigos). Aparece mientras haya fechas cargadas |
| `eeuu_fred` | Bono del Tesoro a 10 años, tasa de la Fed e inflación (FRED) |
| `resultados_anuales` | Ingresos, utilidad operativa, utilidad neta y margen neto por año fiscal de cualquier acción que reporte a la SEC (también para los amigos) |
| `publicar_resumen` | Guarda el resumen del día que ven todos en el panel (solo el dueño; la usa su tarea programada de cada mañana). Reemplaza el de hoy y rechaza enlaces de dominios desconocidos |

- **Mismos datos y reglas que el panel:** lee la misma caché de KV, renueva solo lo vencido con las mismas reglas (acciones solo con la bolsa abierta) y cuenta para el mismo freno de 600 créditos. Solo responde por los símbolos de la lista; para otros, Claude debe usar el conector oficial de Twelve Data.
- **Por qué un Worker aparte:** Access no deja pasar a los servidores de Claude, y su login para conectores (*Managed OAuth*) falla en claude.ai web y móvil ([anthropics/claude-ai-mcp#410](https://github.com/anthropics/claude-ai-mcp/issues/410)). `mercados-mcp` no está detrás de Access: es su propio servidor OAuth 2.1, con la librería oficial `@cloudflare/workers-oauth-provider` (DCR, CIMD, PKCE, tokens guardados como hash en la KV `OAUTH_KV`).
- **Login:** Claude abre `/authorize` → página de permiso (cliente y destino a la vista; solo destinos `claude.ai`/`claude.com` o apps locales) → **Permitir** lleva a la app, `/conector/identidad`, donde Access confirma tu correo → la app lo firma (HMAC con `LOGIN_LINK_SECRET`, 2 min) y vuelve a `/callback` → código → `/token`. El `state` queda atado al navegador que empezó (cookie `__Host-`), así que un enlace robado no sirve en otro.
- **Quién puede:** por ahora solo el dueño (`OWNER_EMAILS`), en el login y en **cada** pedido a `/mcp`: si sacas un correo de la lista, su token deja de servir.
- **Agregarlo en Claude:** claude.ai → Customize → Connectors → **+ Add** → **Add custom connector** → URL `https://mercados-mcp.mercados.workers.dev/mcp`. En el plan gratis de Claude solo se permite un conector personalizado.
- **Secretos de `mercados-mcp`:** `OWNER_EMAILS`, `LOGIN_LINK_SECRET` (**el mismo** que en la app), `TWELVE_DATA_API_KEY`, `FRED_API_KEY` y, si la usas, `FINNHUB_API_KEY`. Si cambias una clave en la app, cámbiala también aquí.

## Estructura

```
src/
  index.ts              app: router, validación de Access, cabeceras de seguridad
  mcp-worker.ts         Worker del conector: OAuth propio (permiso, login, tokens) y /mcp
  mcp.ts                servidor MCP y sus herramientas (lo usa mcp-worker.ts)
  lib/signed.ts         mensajes firmados (HMAC) entre la app y el conector
  auth/access.ts        verificación del JWT de Cloudflare Access (jose)
  services/market.ts    caché en KV, freno de créditos y qué símbolos renovar
  services/portfolio.ts cartera simulada: operaciones, costo promedio, valorización y comparación con el SPY
  services/news.ts      noticias: fuentes RSS, caché de las generales y titulares por acción
  services/summary.ts   resumen del día: validación, enlaces permitidos y los últimos 7 días
  services/earnings.ts  resultados de empresas de la lista (Finnhub, solo el dueño) para el calendario y la ficha
  services/company.ts   datos de la empresa para la ficha (Finnhub, solo el dueño)
  services/factors.ts   notas por factores A–F frente a las comparables (Finnhub, solo el dueño)
  services/financials.ts resultados de la SEC, anuales y trimestrales: conceptos por línea, NIIF si hace falta y caché de 7 días
  services/quality.ts   calidad del negocio: ROIC, Piotroski, dividendos, recompras y acciones (SEC)
  services/filings.ts   reportes presentados a la SEC, con enlace al documento (caché de 12 horas)
  lib/quarters.ts       trimestres sueltos y últimos 12 meses a partir de los acumulados de los 10-Q
  lib/claude.ts         la API de Claude (SDK oficial): pedido simple, lectura con web_fetch y preguntas con herramientas; precios y medidor del gasto
  services/ia.ts        Claude dentro de Rueda: resumir un reporte, explicar la ficha y «Pregúntale a Rueda», con sus topes
  services/ia-datos.ts  los datos públicos que puede pedir «Pregúntale a Rueda»
  game/ia.ts            el libro del gasto en la API (por persona y día, y por mes), en el Durable Object
  (public/valuation-core.js: las cuentas de valoración, compartidas por el panel y el servidor)
  (public/bench-core.js: el banco de pruebas, que corre en el navegador: reglas, comparación con el azar y estudio de resultados)
  services/hapi.ts      cuenta de Hapi cifrada: guarda y devuelve el texto cifrado de cada persona, y los precios para valorizarla
  services/people.ts    «Personas»: quién puede entrar (lista en KV) y su copia a Access
  game/juego.ts         lo que comparten los juegos: jugadores, semanas, almacenamiento y errores por RPC
  game/juego-do.ts      el Durable Object que atiende los juegos (de a un pedido)
  game/minijuegos.ts    los otros juegos de la hoja: gráfico del día, 2/3 del promedio y liga de acciones
  game/grafico.ts       gráfico del día: serie de cada día, respuestas y rachas
  game/dos-tercios.ts   2/3 del promedio: números de la semana, cierre y victorias
  game/acciones.ts      liga de acciones: claves de cada uno, órdenes al cierre de NY, valor diario, temporadas de quincena y campeones
  game/series.ts        series públicas (BCRP y FRED) del gráfico del día
  lib/secretbox.ts      cifrado de las claves de Twelve Data de los jugadores (AES-GCM, llave derivada de LOGIN_LINK_SECRET)
  lib/access-api.ts     cliente de la API de Cloudflare Access: reescribe los correos de la política de Rueda
  services/xray.ts      rayos X de la cartera simulada: composición, concentración y riesgo
  services/eod.ts       lista diaria: cierres de hasta 20 símbolos más y la tarea programada que los renueva
  lib/forecasts.ts      pronósticos del grupo: preguntas desde el calendario, puntos y cómo se resuelve cada una
  services/forecasts.ts pronósticos del grupo: jugadores, pronósticos en KV, lo que ve cada uno y la resolución automática
  lib/finnhub.ts        cliente de Finnhub (calendario de resultados y datos de empresa)
  lib/sec.ts            cliente de la SEC (buscador de EDGAR y conceptos XBRL anuales)
  lib/rss.ts            lector de RSS por stream (corta apenas tiene los titulares que necesita)
  lib/twelvedata.ts     cliente de Twelve Data
  lib/bcrp.ts           cliente del BCRP (tolera el aviso HTML que agrega tras el JSON)
  lib/fred.ts           cliente de FRED
  lib/market-hours.ts   horario de la bolsa de Nueva York
  lib/stats.ts          rendimiento, volatilidad, mayor caída, peor/mejor día
  lib/indicators.ts     medias móviles simples y exponenciales, Bollinger, RSI, MACD, alineación por fecha y correlación
  lib/calendar.ts       calendario económico: fechas oficiales cargadas por año y conversión a la hora de Lima
  mock.ts               datos ficticios para desarrollo local
public/                 index.html, app.js (gráficos en SVG propios), styles.css
  manifest.webmanifest  app instalable: nombre, colores e íconos (icons/)
  sw.js                 service worker mínimo: aviso sin conexión, no guarda nada
  hapi-core.js          cuenta de Hapi en el navegador: comisiones, validación, libro y lo que se muestra
  hapi-crypto.js        cifrado de la cuenta con la frase (PBKDF2 + AES-GCM) y la clave recordada en el equipo
  hapi-statement.js     lector del estado de cuenta de Hapi (PDF) y qué agregar a la cuenta
  vendor/pdfjs/         pdf.js 4.10.38 (legacy, Apache 2.0) para leer el PDF en el navegador
scripts/icons.mjs       íconos PNG de la app con el dibujo de icon.svg (npm run icons), sin dependencias
test/                   pruebas con vitest
```

## Desarrollo local

```bash
npm install
cp .env.example .env    # DEV_MODE=true y MOCK_DATA=true: datos ficticios, sin Access
npm run dev
```

Con `DEV_MODE=true` la validación de Access se salta **solo** si la petición llega a `localhost`/`127.0.0.1`. Pruebas: `npm test` y `npm run typecheck`.

## Despliegue

Cada push a `main` ejecuta GitHub Actions: typecheck, pruebas y `wrangler deploy` de los **dos** Workers (`mercados` y `mercados-mcp`). Los pull requests solo ejecutan las pruebas. `mercados` tiene una tarea programada (cron cada 10 minutos: lista diaria y resultados de los pronósticos) que el despliegue registra solo; se ve en Workers → mercados → Settings → Trigger events. El Durable Object del mercado (`JuegoDO`) también lo crea el despliegue, con la migración `v1` de `wrangler.jsonc`: no hay que crear nada en el panel.

- **Secretos del repo** (GitHub → Settings → Secrets and variables → Actions): `CLOUDFLARE_API_TOKEN` (plantilla «Edit Cloudflare Workers») y `CLOUDFLARE_ACCOUNT_ID`.
- **Secretos de `mercados`** (panel de Cloudflare → Workers → mercados → Settings → Variables and Secrets, tipo **Secret**): `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `OWNER_EMAILS`, `TWELVE_DATA_API_KEY`, `FRED_API_KEY`, `LOGIN_LINK_SECRET` y, opcionales, `FINNHUB_API_KEY` (clave gratis de finnhub.io, para los resultados de empresas), `ACCESS_API_TOKEN` (para que «Personas» escriba en Access), `COINGECKO_API_KEY` (clave Demo gratis de CoinGecko, para «Cripto»), `ANTHROPIC_API_KEY` (clave de la API de Claude, para las funciones con Claude; se paga por uso) y `OWNER_BIRTHDAY` (tu cumpleaños, `MM-DD`: ese día Rueda lo celebra con un detalle chico para todos; va como secreto porque el repositorio es público). `ALLOWED_EMAILS` es la lista vieja: solo hace falta hasta el primer cambio en «Personas». El despliegue los conserva. Para comprobarlos: `/api/status` → `config`.
- **Secretos de `mercados-mcp`:** ver la sección del conector.

## Problemas conocidos

| Síntoma | Causa | Solución |
|---|---|---|
| «Acceso restringido» / 503 | Falta `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` u `OWNER_EMAILS` | Cárgalos en el panel de Cloudflare |
| «Personas» dice que Cloudflare no se actualizó | El token no tiene el permiso «Access: Apps and Policies → Edit», o la app tiene varias políticas con correos | Rehacer el token con ese permiso, o ponerle «Personas de Rueda» de nombre a la política de los amigos; después, «Reintentar» |
| Un secreto con `formatOk: false` | Pegado con Ctrl+V en un prompt oculto de la terminal (guarda `\u0016`) | Cárgalo desde el panel de Cloudflare |
| Precios «Guardado hace…» | Se alcanzó el freno de créditos o Twelve Data no respondió | Esperar al día siguiente (UTC) o revisar `/api/status` |
| Desde 2028, gasto de créditos en feriados de EE. UU. | El calendario de la NYSE está cargado hasta `NYSE_CALENDAR_UNTIL` (2027; `/api/status` → `marketCalendarUntil`) | Agregar el año nuevo en `lib/market-hours.ts`, desde nyse.com/markets/hours-calendars |
| Claude no logra conectar el conector | `LOGIN_LINK_SECRET` distinto en los dos Workers, o tu correo no está en `OWNER_EMAILS` de `mercados-mcp` | Vuelve a cargar el secreto igual en ambos; revisa `OWNER_EMAILS` |
| El conector responde «Falta TWELVE_DATA_API_KEY» | `mercados-mcp` tiene sus propios secretos | Carga la clave también en `mercados-mcp` |
| El resumen del día no cambia (se queda el de ayer) | Falló la tarea programada: permiso del conector vencido, límite de uso del plan o la tarea apagada | En claude.ai/code/routines, abre la tarea y mira su última ejecución. Si el conector pide permiso, reconéctalo en claude.ai |
| La app instalada en iPhone o iPad pide el código otra vez | Agregada a inicio, no comparte la sesión ni lo guardado con Safari | Entrar una vez dentro de la app (y escribir ahí la frase de Hapi). Para que no lo pida tan seguido, subir la duración de la sesión de Access |
| El freno cuenta unos créditos de menos | El panel (desde Lima) y Claude (desde EE. UU.) escriben el contador en KV, que tarda hasta 60 s en propagarse | Aceptado: el margen de 200 créditos lo cubre |
