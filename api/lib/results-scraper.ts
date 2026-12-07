/**
 * Scraper de resultados de loterías para Banca Victoria.
 *
 * Fuente principal: loterias.do (HTML estático / semi-estático).
 * Fallback: nacionalloteria.com y estructuras genéricas.
 *
 * NO guarda nada automáticamente. Solo obtiene números para vista previa.
 * El admin/supervisor debe confirmar antes de importar vía winner.create.
 */

export type ScrapedResult = {
  /** Nombre de lotería tal como aparece en el sistema (seed) */
  systemName: string;
  /** Nombre detectado en la fuente externa */
  sourceName: string;
  firstPrize: string;
  secondPrize: string;
  thirdPrize: string;
  /** YYYY-MM-DD */
  date: string;
  source: string;
  confidence: "high" | "medium" | "low";
};

/** Mapeo: nombre en el sistema → posibles nombres/aliases en fuentes externas */
export const LOTTERY_ALIASES: Record<string, string[]> = {
  "Gana Mas": ["nacional gana mas", "nacional gana más", "gana mas", "gana más", "juega mas pega mas"],
  // En Victoria, el nombre "Nacional" representa el sorteo Nacional Noche.
  // No usar alias genéricos que puedan absorber Gana Más.
  Nacional: ["nacional noche", "loteria nacional noche", "lotería nacional noche", "nacional"],
  "Leídsa": ["leidsa", "leídsa", "quiniela pale", "quiniela palé", "pega 3 mas", "pega 3 más"],
  "Real Dia": ["real dia", "real día", "quiniela real", "loteria real dia"],
  "Real Noche": ["real noche", "quiniela real noche"],
  "Florida Dia": ["florida dia", "florida día", "florida mid-day", "florida midday"],
  "Florida Noche": ["florida noche", "florida evening", "florida night"],
  "New Jersey Dia": ["new jersey dia", "new jersey día", "nj mid-day", "jersey mid"],
  "New Jersey Noche": ["new jersey noche", "nj evening", "jersey evening"],
  "Georgia Dia": ["georgia dia", "georgia día", "georgia mid-day"],
  "Georgia Tarde": ["georgia tarde", "georgia evening", "georgia night"],
  "Primera Día": ["primera dia", "primera día", "la primera dia", "quiniela la primera"],
  "Primera Noche": ["primera noche", "la primera noche"],
  "La Suerte Día": ["la suerte dia", "la suerte día", "suerte dia"],
  "La Suerte Tarde": ["la suerte tarde", "suerte tarde", "suerte noche"],
  "LoteDom Día": ["lotedom dia", "lotedom día", "lote dom dia"],
  "LoteDom Noche": ["lotedom noche", "lote dom noche"],
  "Anguila 9:00 AM": ["anguila 9", "anguila 09", "anguilla 9"],
  "Anguila 10:00 AM": ["anguila 10", "anguilla 10"],
  "Anguila 13:00": ["anguila 13", "anguila 1:00", "anguilla 13"],
  "Anguila 21:00": ["anguila 21", "anguila 9:00 pm", "anguilla 21"],
  "Haití 9:30 AM": ["haiti 9", "haití 9", "haiti 09"],
  "Haití 19:30": ["haiti 19", "haití 19", "haiti noche"],
  "Loteka Día": ["loteka dia", "loteka día", "quiniela loteka"],
  "Loteka Noche": ["loteka noche"],
  "King Día": ["king dia", "king día", "king lottery dia"],
  "King Noche": ["king noche", "king lottery noche"],
};

function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pad2(n: string): string {
  const digits = n.replace(/\D/g, "");
  if (!digits) return "";
  return digits.padStart(2, "0").slice(-2);
}

function matchSystemName(sourceLabel: string): string | null {
  const n = normalize(sourceLabel);
  if (!n) return null;

  // Prioridad explícita: si el nombre contiene Gana Más, nunca clasificarlo
  // como Nacional aunque también contenga la palabra "nacional".
  if (/\b(gana mas|juega mas pega mas)\b/.test(n)) return "Gana Mas";

  // Coincidencia por frase completa, ordenando los alias más específicos primero.
  // Se evita alias.includes(n), que hacía que nombres cortos coincidieran
  // accidentalmente con sorteos diferentes.
  const candidates = Object.entries(LOTTERY_ALIASES)
    .flatMap(([systemName, aliases]) => aliases.map((alias) => ({ systemName, alias: normalize(alias) })))
    .sort((a, b) => b.alias.length - a.alias.length);

  for (const candidate of candidates) {
    if (!candidate.alias) continue;
    const escaped = candidate.alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|\\s)${escaped}($|\\s)`).test(n)) return candidate.systemName;
  }
  return null;
}

function todayISO(): string {
  const d = new Date();
  // America/Santo_Domingo ≈ UTC-4
  const local = new Date(d.getTime() - 4 * 60 * 60 * 1000);
  return local.toISOString().slice(0, 10);
}

function parseDateFromText(text: string): string | null {
  // dd-mm-yyyy or dd/mm/yyyy
  const m1 = text.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (m1) {
    const [, dd, mm, yyyy] = m1;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  // yyyy-mm-dd
  const m2 = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m2) return m2[0];
  return null;
}

/** Extrae trios de números (00-99) de un bloque de texto */
function extractTriple(text: string): [string, string, string] | null {
  const nums = text.match(/\b\d{1,2}\b/g);
  if (!nums || nums.length < 3) return null;
  const a = pad2(nums[0]);
  const b = pad2(nums[1]);
  const c = pad2(nums[2]);
  if (!a || !b || !c) return null;
  return [a, b, c];
}

/**
 * Parseo genérico de HTML: busca secciones con nombres de lotería
 * y los 3 números siguientes.
 */
function parseGenericHtml(html: string, sourceUrl: string): ScrapedResult[] {
  const results: ScrapedResult[] = [];
  const date = parseDateFromText(html) || todayISO();

  // Quitar scripts/styles
  const clean = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");

  // Buscar cada alias sobre texto normalizado. Se recorren todas las
  // coincidencias, no solo la primera: "Nacional" también aparece dentro
  // del nombre "Nacional Gana Más" en algunas páginas.
  const searchable = normalize(clean);
  for (const [systemName, aliases] of Object.entries(LOTTERY_ALIASES)) {
    if (results.some((r) => r.systemName === systemName)) continue;

    for (const alias of aliases) {
      const normalizedAlias = normalize(alias);
      if (!normalizedAlias) continue;
      const escapedAlias = normalizedAlias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(
        `${escapedAlias}[^0-9]{0,40}(\\d{1,2})\\D{1,8}(\\d{1,2})\\D{1,8}(\\d{1,2})`,
        "gi"
      );

      let m: RegExpExecArray | null;
      while ((m = re.exec(searchable)) !== null) {
        // "Nacional Gana Más" es un sorteo distinto. No permitir que el
        // alias corto "nacional" capture los números pertenecientes a Gana Más.
        if (
          systemName === "Nacional" &&
          /nacional\s+(?:gana\s+mas|juega\s+mas\s+pega\s+mas)/i.test(m[0])
        ) {
          continue;
        }

        const first = pad2(m[1]);
        const second = pad2(m[2]);
        const third = pad2(m[3]);
        if (!first || !second || !third) continue;

        results.push({
          systemName,
          sourceName: alias,
          firstPrize: first,
          secondPrize: second,
          thirdPrize: third,
          date,
          source: sourceUrl,
          confidence: "medium",
        });
        break;
      }
      if (results.some((r) => r.systemName === systemName)) break;
    }
  }

  return results;
}

async function fetchText(url: string, timeoutMs = 12000): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; BancaVictoria/1.0; +results-preview)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

const SOURCES = [
  "https://loterias.do/",
  "https://loterias.do/leidsa/",
  "https://www.nacionalloteria.com/republica-dominicana/resultados-leidsa.php",
];

/** Consulta EnLoteria mediante su API oficial. El token solo se lee en servidor. */
async function fetchEnLoteriaResults(dateIso: string): Promise<{ results: ScrapedResult[]; errors: string[] }> {
  const token = process.env.ENLOTERIA_TOKEN?.trim();
  if (!token) {
    const message = "EnLoteria: falta configurar ENLOTERIA_TOKEN en el entorno del servidor";
    console.warn(`[results-scraper] ${message}`);
    return { results: [], errors: [message] };
  }

  const results: ScrapedResult[] = [];
  const errors: string[] = [];
  const base = "https://enloteria.com/api/v1";
  const seenEventIds = new Set<string>();
  let cursor: string | null = null;
  let pages = 0;
  let totalEvents = 0;
  let ignoredWrongDate = 0;
  let ignoredUnmapped = 0;
  let ignoredInvalidNumbers = 0;
  let ignoredEventTypes = 0;
  let lastCursor: string | null = null;

  // EnLoteria interpreta since_time como ISO-8601. Los sorteos dominicanos
  // usan hora local UTC-4: iniciar a medianoche UTC omite las primeras
  // cuatro horas del día seleccionado en República Dominicana.
  const sinceTime = `${dateIso}T00:00:00-04:00`;

  try {
    do {
      const url = new URL(`${base}/events`);
      if (cursor) url.searchParams.set("since", cursor);
      else url.searchParams.set("since_time", sinceTime);
      url.searchParams.set("limit", "500");

      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": "BancaVictoria/1.0 (+https://zero-3-victoria.onrender.com)",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        // El cuerpo puede contener detalles útiles del proveedor; nunca registrar
        // cabeceras, URL con credenciales ni el valor del token.
        const body = (await response.text()).slice(0, 300).replace(/\s+/g, " ");
        throw new Error(`API respondió HTTP ${response.status}${body ? `: ${body}` : ""}`);
      }

      const payload = await response.json() as {
        events?: Array<{
          id?: string;
          type?: string;
          data?: {
            lottery?: { id?: number; name?: string; slug?: string; country?: string; url?: string };
            drawing?: { id?: number; date?: string; numbers?: Array<string | number> };
          };
        }>;
        has_more?: boolean;
        next_cursor?: string;
        server_time?: string;
      };

      if (!Array.isArray(payload.events)) {
        throw new Error("respuesta inválida: no contiene una lista events");
      }

      totalEvents += payload.events.length;
      for (const event of payload.events) {
        if (event.id) {
          if (seenEventIds.has(event.id)) continue;
          seenEventIds.add(event.id);
        }

        if (event.type === "drawing.deleted") {
          ignoredEventTypes++;
          continue;
        }
        if (event.type && !["drawing.published", "drawing.updated"].includes(event.type)) {
          ignoredEventTypes++;
          continue;
        }

        const lottery = event.data?.lottery;
        const drawing = event.data?.drawing;
        const nums = drawing?.numbers;
        if (!lottery || !drawing || !Array.isArray(nums) || nums.length < 3) {
          ignoredInvalidNumbers++;
          continue;
        }

        const drawingDate = String(drawing.date || "").slice(0, 10);
        if (drawingDate !== dateIso) {
          ignoredWrongDate++;
          continue;
        }

        const label = `${lottery.name || ""} ${lottery.slug || ""}`.trim();
        const systemName = matchSystemName(label);
        if (!systemName) {
          ignoredUnmapped++;
          continue;
        }

        const firstPrize = pad2(String(nums[0]));
        const secondPrize = pad2(String(nums[1]));
        const thirdPrize = pad2(String(nums[2]));
        if (!firstPrize || !secondPrize || !thirdPrize) {
          ignoredInvalidNumbers++;
          continue;
        }

        results.push({
          systemName,
          sourceName: lottery.name || lottery.slug || "EnLoteria",
          firstPrize,
          secondPrize,
          thirdPrize,
          date: drawingDate,
          source: `EnLoteria (${lottery.country || "API"})`,
          confidence: "high",
        });
      }

      const next = payload.has_more && payload.next_cursor ? String(payload.next_cursor) : null;
      if (next && (next === cursor || next === lastCursor)) {
        errors.push("EnLoteria: el cursor de paginación se repitió; se detuvo para evitar un bucle");
        cursor = null;
        break;
      }
      lastCursor = cursor;
      cursor = next;
      pages++;
    } while (cursor && pages < 10);

    if (cursor) errors.push("EnLoteria: se alcanzó el límite de 10 páginas; algunos eventos pueden quedar pendientes");

    console.info(
      `[results-scraper] EnLoteria ${dateIso}: pages=${pages}, events=${totalEvents}, ` +
      `mapped=${results.length}, wrongDate=${ignoredWrongDate}, unmapped=${ignoredUnmapped}, ` +
      `invalid=${ignoredInvalidNumbers}, ignoredTypes=${ignoredEventTypes}`
    );
    if (totalEvents === 0) {
      errors.push(`EnLoteria: la API respondió correctamente, pero no devolvió eventos para consultar desde ${sinceTime}`);
    } else if (results.length === 0) {
      errors.push(
        `EnLoteria: devolvió ${totalEvents} eventos, pero ninguno pudo asignarse a las loterías de Victoria para ${dateIso} ` +
        `(fuera de fecha: ${ignoredWrongDate}; sin alias: ${ignoredUnmapped}; números inválidos: ${ignoredInvalidNumbers})`
      );
    }
  } catch (e: any) {
    const message = `EnLoteria: ${e?.message || String(e)}`;
    errors.push(message);
    console.error(`[results-scraper] ${message}`);
  }

  return { results, errors };
}

/**
 * Obtiene resultados de todas las fuentes configuradas.
 * Nunca lanza si una fuente falla; acumula lo que pueda.
 */
export async function scrapeAllResults(opts?: {
  date?: string;
  onlySystemNames?: string[];
}): Promise<{ results: ScrapedResult[]; errors: string[]; scrapedAt: string }> {
  const errors: string[] = [];
  const bySystem = new Map<string, ScrapedResult>();
  const requestedDate = opts?.date || todayISO();

  // EnLoteria es una API independiente; se consulta en el servidor usando el token privado de Render.
  const enlo = await fetchEnLoteriaResults(requestedDate);
  errors.push(...enlo.errors);
  for (const result of enlo.results) {
    if (opts?.onlySystemNames && !opts.onlySystemNames.includes(result.systemName)) continue;
    bySystem.set(result.systemName, result);
  }

  // Consultar las fuentes en paralelo para que tres páginas lentas no sumen
  // sus tiempos de espera. Se conserva el orden original al procesar respuestas.
  const sourceResponses = await Promise.all(
    SOURCES.map(async (url) => {
      try {
        return { url, html: await fetchText(url, 8000), error: null as string | null };
      } catch (e: any) {
        return { url, html: null, error: e?.message || String(e) };
      }
    })
  );

  for (const response of sourceResponses) {
    if (response.error || response.html === null) {
      errors.push(`${response.url}: ${response.error || "Sin respuesta"}`);
      continue;
    }
    const parsed = parseGenericHtml(response.html, response.url);
    for (const r of parsed) {
      if (opts?.onlySystemNames && !opts.onlySystemNames.includes(r.systemName)) continue;
      // Preferir primera aparición (fuentes en orden de prioridad)
      if (!bySystem.has(r.systemName)) {
        // Conservar la fecha detectada en la fuente. Nunca sustituirla por
        // la fecha seleccionada en la interfaz: eso mostraba resultados de ayer como de hoy.
        bySystem.set(r.systemName, r);
      }
    }
  }

  // Si faltan loterías críticas y está instalado Playwright, intentar JS-render
  const missingCritical = (opts?.onlySystemNames || Object.keys(LOTTERY_ALIASES)).filter(
    (n) => !bySystem.has(n) && /leidsa|nacional|loteka|real|gana/i.test(n)
  );
  if (missingCritical.length > 0) {
    try {
      const pw = await scrapeWithPlaywrightOptional(missingCritical);
      for (const r of pw.results) {
        if (!bySystem.has(r.systemName)) bySystem.set(r.systemName, r);
      }
      errors.push(...pw.errors);
    } catch (e: any) {
      errors.push(`playwright: ${e?.message || String(e)}`);
    }
  }

  return {
    results: Array.from(bySystem.values()),
    errors,
    scrapedAt: new Date().toISOString(),
  };
}

/**
 * Playwright opcional: solo si está instalado `playwright` en node_modules.
 * No es dependencia obligatoria; si no está, se ignora en silencio.
 */
async function scrapeWithPlaywrightOptional(
  systemNames: string[]
): Promise<{ results: ScrapedResult[]; errors: string[] }> {
  const errors: string[] = [];
  const results: ScrapedResult[] = [];
  let playwright: any;
  try {
    // @ts-ignore optional dependency
    playwright = await import("playwright");
  } catch {
    return { results, errors: ["Playwright no instalado (opcional). Usa: npm i playwright && npx playwright install chromium"] };
  }

  let browser: any;
  try {
    browser = await playwright.chromium.launch({ headless: true });
  } catch (e: any) {
    return { results, errors: [`No se pudo iniciar Chromium: ${e?.message || String(e)}`] };
  }
  try {
    const page = await browser.newPage();
    const urls = ["https://loterias.do/", "https://www.leidsa.com/"];
    for (const url of urls) {
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 10000 });
        await page.waitForTimeout(800);
        const html = await page.content();
        const parsed = parseGenericHtml(html, url + "#pw");
        for (const r of parsed) {
          if (systemNames.length && !systemNames.includes(r.systemName)) continue;
          if (!results.some((x) => x.systemName === r.systemName)) {
            results.push({ ...r, confidence: "high", source: url + " (playwright)" });
          }
        }
      } catch (e: any) {
        errors.push(`pw ${url}: ${e?.message || String(e)}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return { results, errors };
}

/**
 * Vista previa manual: el operador puede pegar 3 números por lotería
 * (útil cuando el scraper no encuentra algo).
 */
export function buildManualPreview(

  items: Array<{ systemName: string; first: string; second: string; third: string; date?: string }>
): ScrapedResult[] {
  const date = todayISO();
  return items
    .map((it) => {
      const first = pad2(it.first);
      const second = pad2(it.second);
      const third = pad2(it.third);
      if (!first || !second || !third) return null;
      return {
        systemName: it.systemName,
        sourceName: "manual",
        firstPrize: first,
        secondPrize: second,
        thirdPrize: third,
        date: it.date || date,
        source: "manual",
        confidence: "high" as const,
      };
    })
    .filter(Boolean) as ScrapedResult[];
}

export { matchSystemName, todayISO, pad2 };
