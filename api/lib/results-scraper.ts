import type { Browser } from "playwright";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
  /** Resultados originales de juegos Pick-3 / Pick-4, cuando la fuente los ofrece. */
  pick3Number?: string;
  pick4Number?: string;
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
  "Florida Dia": ["florida dia", "florida día", "florida day", "florida mid-day", "florida midday"],
  "Florida Noche": ["florida noche", "florida evening", "florida night"],
  "New Jersey Dia": ["new jersey dia", "new jersey día", "nj mid-day", "jersey mid"],
  "New Jersey Noche": ["new jersey noche", "nj evening", "jersey evening"],
  "New York Dia": ["new york dia", "new york día", "new york midday"],
  "New York Noche": ["new york noche", "new york evening", "new york night"],
  "Georgia Dia": ["georgia dia", "georgia día", "georgia mid-day"],
  "Georgia Tarde": ["georgia tarde", "georgia evening", "georgia night"],
  "Primera Día": ["primera dia", "primera día", "la primera dia", "quiniela la primera"],
  "Primera Noche": ["primera noche", "la primera noche"],
  "La Suerte Día": ["la suerte dia", "la suerte día", "suerte dia"],
  "La Suerte Tarde": ["la suerte tarde", "suerte tarde", "suerte noche"],
  "LoteDom Día": ["lotedom dia", "lotedom día", "lote dom dia"],
  "LoteDom Noche": ["lotedom noche", "lote dom noche"],
  "Anguila 9:00 AM": ["anguila 9", "anguila 09", "anguilla 9", "anguilla 9am", "anguila 9am"],
  "Anguila 10:00 AM": ["anguila 10", "anguilla 10", "anguilla 10am", "anguila 10am"],
  "Anguila 13:00": ["anguila 13", "anguila 1:00", "anguilla 13", "anguilla 1pm", "anguila 1pm"],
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
  // Rellenar solo números cortos; nunca truncar resultados de 3 o 4 cifras.
  return digits.padStart(2, "0");
}

function matchSystemName(sourceLabel: string, companyLabel = ""): string | null {
  const cleanLabel = sourceLabel.replace(/\bbolet\b/gi, " ");

  // Gana Más debe tener prioridad sobre Nacional: algunas fuentes muestran
  // ambos nombres juntos y "nacional" no debe capturar Gana Más.
  const matchInLabel = (label: string, allowSingleWordAliases: boolean): string | null => {
    const normalizedLabel = normalize(label);
    if (!normalizedLabel) return null;

    if (/\bgana\s+mas\b/.test(normalizedLabel)) return "Gana Mas";

    const candidates = Object.entries(LOTTERY_ALIASES)
      .flatMap(([systemName, aliases]) =>
        aliases
          .map((alias) => ({ systemName, alias: normalize(alias) }))
          .filter(({ alias }) => {
            if (!alias) return false;
            // El nombre de la compañía puede ser genérico ("Nacional",
            // "Real", etc.). En ese contexto solo aceptamos alias compuestos.
            if (!allowSingleWordAliases && !alias.includes(" ")) return false;
            return true;
          })
      )
      .sort((a, b) => b.alias.length - a.alias.length);

    for (const { systemName, alias } of candidates) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(`(^|\\s)${escaped}(?=\\s|$)`);
      if (pattern.test(normalizedLabel)) return systemName;
    }

    return null;
  };

  // La fuente principal de identificación siempre es el nombre del sorteo.
  const directMatch = matchInLabel(cleanLabel, true);
  if (directMatch) return directMatch;

  // La compañía solo complementa el nombre del sorteo; no puede asignar
  // una lotería por un alias de una sola palabra.
  if (companyLabel.trim()) {
    return matchInLabel(`${cleanLabel} ${companyLabel}`, false);
  }

  return null;
}

function todayISO(): string {
  // El calendario de Victoria usa la fecha local de Guayana Francesa.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Cayenne",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values: Record<string, string> = {};
  for (const part of parts) values[part.type] = part.value;
  return `${values.year}-${values.month}-${values.day}`;
}

function extractDatesFromText(text: string): string[] {
  const found = new Set<string>();
  const numeric = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g;
  for (const match of text.matchAll(numeric)) {
    const [, dd, mm, yyyy] = match;
    const day = Number(dd), month = Number(mm);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      found.add(`${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`);
    }
  }
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  for (const match of text.matchAll(iso)) found.add(match[0]);

  const months: Record<string, string> = {
    jan: "01", january: "01", enero: "01", ene: "01",
    feb: "02", february: "02", febrero: "02",
    mar: "03", march: "03", marzo: "03",
    apr: "04", april: "04", abril: "04", abr: "04",
    may: "05", mayo: "05",
    jun: "06", june: "06", junio: "06",
    jul: "07", july: "07", julio: "07",
    aug: "08", august: "08", agosto: "08", ago: "08",
    sep: "09", sept: "09", september: "09", septiembre: "09", setiembre: "09",
    oct: "10", october: "10", octubre: "10",
    nov: "11", november: "11", noviembre: "11",
    dec: "12", december: "12", diciembre: "12", dic: "12",
  };
  const normalized = normalize(text);
  // Español: 18 de nov de 2026
  const spanish = /\b(\d{1,2})\s+de\s+([a-z]+)\s+(?:de\s+)?(\d{4})\b/g;
  for (const match of normalized.matchAll(spanish)) {
    if (months[match[2]]) found.add(`${match[3]}-${months[match[2]]}-${match[1].padStart(2, "0")}`);
  }
  // Inglés: Dec 05, 2026
  const english = /\b([a-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/g;
  for (const match of normalized.matchAll(english)) {
    if (months[match[1]]) found.add(`${match[3]}-${months[match[1]]}-${match[2].padStart(2, "0")}`);
  }
  return Array.from(found);
}

function parseDateFromText(text: string): string | null {
  return extractDatesFromText(text)[0] || null;
}


/**
 * Parseo genérico de HTML: busca secciones con nombres de lotería
 * y los 3 números siguientes.
 */
function parseGenericHtml(html: string, sourceUrl: string, requestedDate: string): ScrapedResult[] {
  const results: ScrapedResult[] = [];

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
  // Algunas páginas mezclan resultados de hoy y de ayer. Si hay más de una
  // fecha visible, no usar esa página para importar automáticamente: evita
  // adjudicar el sorteo nocturno anterior al día seleccionado.
  const pageDates = extractDatesFromText(clean);
  if (pageDates.length !== 1 || pageDates[0] !== requestedDate) return results;
  const resultDate = pageDates[0];

  for (const [systemName, aliases] of Object.entries(LOTTERY_ALIASES)) {
    if (results.some((r) => r.systemName === systemName)) continue;

    for (const alias of aliases) {
      const normalizedAlias = normalize(alias);
      if (!normalizedAlias) continue;
      const escapedAlias = normalizedAlias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(
        `${escapedAlias}[^0-9]{0,40}\\b(\\d{1,2})\\b\\D{1,8}\\b(\\d{1,2})\\b\\D{1,8}\\b(\\d{1,2})\\b`,
        "gi"
      );

      let m: RegExpExecArray | null;
      while ((m = re.exec(searchable)) !== null) {
        // Si la coincidencia misma contiene una fecha, sus dígitos podrían
        // haberse confundido con los premios.
        if (parseDateFromText(m[0])) continue;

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
          date: resultDate,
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
  // Fuentes dominicanas existentes: se conservan.
  "https://loterias.do/",
  "https://loterias.do/leidsa/",
  "https://www.nacionalloteria.com/republica-dominicana/resultados-leidsa.php",
  // Fuentes adicionales solicitadas.
  "https://nylottery.ny.gov/es",
  "https://nylottery.ny.gov/es/live-drawings/",
  "https://floridalottery.com/es/games/winning-numbers",
  "https://www.lotteryusa.com/new-jersey/",
  "https://www.galottery.com/en-us/winning-numbers.html",
  "https://enloteria.com/",
  "https://loteriasdominicanas.com/",
];

/** Identifica Pick-3/Pick-4 y la sesión dentro de los nombres de juegos de EE. UU. */
export function identifyPickGame(label: string): { systemName: string; game: "pick3" | "pick4" } | null {
  const n = normalize(label);
  let state = "";
  if (/\b(new york|ny lottery|ny)\b/.test(n)) state = "New York";
  else if (/\b(new jersey|nj lottery|nj)\b/.test(n)) state = "New Jersey";
  else if (/\b(florida)\b/.test(n)) state = "Florida";
  else if (/\b(georgia)\b/.test(n)) state = "Georgia";
  if (!state) return null;

  const isPick3 = /\b(pick\s*[- ]?3|cash\s*3)\b/.test(n) ||
    (state === "New York" && /\bnumbers\b/.test(n));
  const isPick4 = /\b(pick\s*[- ]?4|win\s*4|cash\s*4)\b/.test(n);
  const game = isPick3 ? "pick3" : isPick4 ? "pick4" : null;
  if (!game) return null;

  const session = /\b(midday|mid day|day|noon)\b/.test(n)
    ? "Dia"
    : /\b(evening|night|eve|pm)\b/.test(n)
      ? (state === "Georgia" ? "Tarde" : "Noche")
      : "";
  if (!session) return null;
  return { systemName: `${state} ${session}`, game };
}

export function extractExactGameNumber(numbers: Array<string | number>, length: 3 | 4): string | null {
  for (const raw of numbers) {
    const digits = String(raw).replace(/\D/g, "");
    if (digits.length === length) return digits;
  }
  // Algunas APIs entregan cada cifra como elemento separado: [8, 9, 2].
  const joined = numbers.map((raw) => String(raw).replace(/\D/g, "")).join("");
  return joined.length === length ? joined : null;
}

/** Consulta EnLoteria mediante su API oficial. El token solo se lee en servidor. */
async function fetchEnLoteriaResults(dateIso: string): Promise<{ results: ScrapedResult[]; errors: string[]; unmappedLabels: string[] }> {
  const token = process.env.ENLOTERIA_TOKEN?.trim();
  if (!token) {
    const message = "EnLoteria: falta configurar ENLOTERIA_TOKEN en el entorno del servidor";
    console.warn(`[results-scraper] ${message}`);
    return { results: [], errors: [message], unmappedLabels: [] };
  }

  const resultsByDrawing = new Map<string, ScrapedResult>();
  const pickGames = new Map<string, {
    systemName: string;
    date: string;
    pick3Number?: string;
    pick4Number?: string;
    pick3DrawingId?: string;
    pick4DrawingId?: string;
    sourceName: string;
  }>();
  const errors: string[] = [];
  const base = "https://enloteria.com/api/v1";
  const seenEventIds = new Set<string>();
  let cursor: string | null = null;
  let pages = 0;
  let totalEvents = 0;
  let ignoredWrongDate = 0;
  let ignoredUnmapped = 0;
  let ignoredNonConfiguredDraws = 0;
  let ignoredInvalidNumbers = 0;
  let ignoredEventTypes = 0;
  let ignoredTestEvents = 0;
  let deletedDrawings = 0;
  const unmappedLabels = new Set<string>();
  let lastCursor: string | null = null;

  // La fecha que selecciona Victoria es la fecha local de Guayana (UTC-3).
  // Se consulta desde esa medianoche y luego se filtra por drawing.date exacta.
  const sinceTime = `${dateIso}T00:00:00-03:00`;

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
          test?: boolean;
          data?: {
            lottery?: { id?: number; name?: string; slug?: string; company?: string | { name?: string; slug?: string }; country?: string; url?: string };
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

        if (event.test === true) {
          ignoredTestEvents++;
          continue;
        }
        if (event.type === "drawing.deleted") {
          const deletedId = event.data?.drawing?.id;
          if (deletedId !== undefined && deletedId !== null) {
            const deletedKey = String(deletedId);
            resultsByDrawing.delete(deletedKey);
            for (const [gameKey, game] of pickGames.entries()) {
              if (game.pick3DrawingId === deletedKey) {
                delete game.pick3DrawingId;
                delete game.pick3Number;
              }
              if (game.pick4DrawingId === deletedKey) {
                delete game.pick4DrawingId;
                delete game.pick4Number;
              }
              if (!game.pick3Number && !game.pick4Number) pickGames.delete(gameKey);
            }
            deletedDrawings++;
          } else {
            ignoredEventTypes++;
          }
          continue;
        }
        if (event.type && !["drawing.published", "drawing.updated"].includes(event.type)) {
          ignoredEventTypes++;
          continue;
        }

        const lottery = event.data?.lottery;
        const drawing = event.data?.drawing;
        const nums = drawing?.numbers;
        if (!lottery || !drawing || !Array.isArray(nums) || nums.length < 1) {
          ignoredInvalidNumbers++;
          continue;
        }

        const drawingDate = String(drawing.date || "").slice(0, 10);
        if (drawingDate !== dateIso) {
          ignoredWrongDate++;
          continue;
        }

        const label = `${lottery.name || ""} ${lottery.slug || ""}`.trim();
        const companyLabel = typeof lottery.company === "string"
          ? lottery.company
          : [lottery.company?.name, lottery.company?.slug].filter(Boolean).join(" / ");
        const diagnosticLabel = [label || "(sin nombre)", companyLabel ? `company=${companyLabel}` : ""].filter(Boolean).join(" · ");
        const pickGame = identifyPickGame(label);
        if (pickGame) {
          const gameNumber = extractExactGameNumber(nums, pickGame.game === "pick3" ? 3 : 4);
          if (!gameNumber) {
            ignoredInvalidNumbers++;
            continue;
          }
          const gameKey = `${pickGame.systemName}:${drawingDate}`;
          const current = pickGames.get(gameKey) || {
            systemName: pickGame.systemName,
            date: drawingDate,
            sourceName: lottery.name || lottery.slug || "EnLoteria",
          };
          if (pickGame.game === "pick3") {
            current.pick3Number = gameNumber;
            if (drawing.id !== undefined) current.pick3DrawingId = String(drawing.id);
          } else {
            current.pick4Number = gameNumber;
            if (drawing.id !== undefined) current.pick4DrawingId = String(drawing.id);
          }
          pickGames.set(gameKey, current);
          continue;
        }

        const systemName = matchSystemName(label, companyLabel);
        if (!systemName) {
          ignoredUnmapped++;
          // EnLotería publica sorteos adicionales de algunas compañías.
          // Victoria solo importa los sorteos que ya existen en su catálogo:
          // estos nombres son juegos independientes y nunca deben asignarse
          // por aproximación a Loteka o Loto Real.
          if (/\bchance\s+express\b|\brapidita\s+extra\b/i.test(normalize(label))) {
            ignoredNonConfiguredDraws++;
          } else {
            unmappedLabels.add(diagnosticLabel);
          }
          continue;
        }

        if (nums.length < 3) {
          ignoredInvalidNumbers++;
          continue;
        }
        const firstPrize = pad2(String(nums[0]));
        const secondPrize = pad2(String(nums[1]));
        const thirdPrize = pad2(String(nums[2]));
        if (!firstPrize || !secondPrize || !thirdPrize) {
          ignoredInvalidNumbers++;
          continue;
        }

        const result: ScrapedResult = {
          systemName,
          sourceName: lottery.name || lottery.slug || "EnLoteria",
          firstPrize,
          secondPrize,
          thirdPrize,
          date: drawingDate,
          source: `EnLoteria (${lottery.country || "API"})`,
          confidence: "high",
        };
        // drawing.updated reemplaza el resultado anterior del mismo sorteo.
        const drawingKey = drawing.id !== undefined
          ? String(drawing.id)
          : `${systemName}:${drawingDate}`;
        resultsByDrawing.set(drawingKey, result);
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
      `mapped=${resultsByDrawing.size}, wrongDate=${ignoredWrongDate}, unmappedEvents=${ignoredUnmapped}, ` +
      `unmappedNames=${unmappedLabels.size}, ` +
      `invalid=${ignoredInvalidNumbers}, ignoredTypes=${ignoredEventTypes}, ` +
      `ignoredNonConfigured=${ignoredNonConfiguredDraws}, test=${ignoredTestEvents}, deleted=${deletedDrawings}, ` +
      `unmappedLabels=${Array.from(unmappedLabels).slice(0, 20).join(" | ") || "none"}`
    );
    if (totalEvents === 0) {
      errors.push(`EnLoteria: la API respondió correctamente, pero no devolvió eventos para consultar desde ${sinceTime}`);
    } else if (
      resultsByDrawing.size === 0 &&
      (unmappedLabels.size > 0 || ignoredNonConfiguredDraws === 0)
    ) {
      errors.push(
        `EnLoteria: no se encontraron resultados de sorteos configurados en Victoria para ${dateIso} ` +
        `(fuera de fecha: ${ignoredWrongDate}; nombres pendientes de alias: ${unmappedLabels.size}; ` +
        `sorteos adicionales ignorados: ${ignoredNonConfiguredDraws}; números inválidos: ${ignoredInvalidNumbers})`
      );
    }
  } catch (e: unknown) {
    const message = `EnLoteria: ${errorMessage(e)}`;
    errors.push(message);
    console.error(`[results-scraper] ${message}`);
  }

  // Combinar juegos separados de Pick-3 y Pick-4 del mismo sorteo y fecha:
  // Pick-3 892 -> primer premio 92; Pick-4 4582 -> segundo 45 y tercero 82.
  for (const game of pickGames.values()) {
    if (!game.pick3Number || !game.pick4Number) {
      errors.push(`${game.systemName}: falta Pick-3 o Pick-4 para completar los tres premios del ${game.date}`);
      continue;
    }
    const result: ScrapedResult = {
      systemName: game.systemName,
      sourceName: game.sourceName,
      firstPrize: game.pick3Number.slice(-2),
      secondPrize: game.pick4Number.slice(0, 2),
      thirdPrize: game.pick4Number.slice(2, 4),
      pick3Number: game.pick3Number,
      pick4Number: game.pick4Number,
      date: game.date,
      source: "EnLoteria (Pick-3 + Pick-4)",
      confidence: "high",
    };
    resultsByDrawing.set(`combined:${game.systemName}:${game.date}`, result);
  }

  return {
    results: Array.from(resultsByDrawing.values()),
    errors,
    unmappedLabels: Array.from(unmappedLabels).slice(0, 30),
  };
}

/**
 * Obtiene resultados de todas las fuentes configuradas.
 * Nunca lanza si una fuente falla; acumula lo que pueda.
 */
export async function scrapeAllResults(opts?: {
  date?: string;
  onlySystemNames?: string[];
}): Promise<{ results: ScrapedResult[]; errors: string[]; scrapedAt: string; diagnostics: { enLoteriaUnmappedLabels: string[] } }> {
  const errors: string[] = [];
  const deferred403Errors: string[] = [];
  const bySystem = new Map<string, ScrapedResult>();
  const requestedDate = opts?.date || todayISO();

  // EnLoteria es una API independiente; se consulta en el servidor usando el token privado de Render.
  const enlo = await fetchEnLoteriaResults(requestedDate);
  errors.push(...enlo.errors);
  for (const result of enlo.results) {
    if (opts?.onlySystemNames && !opts.onlySystemNames.includes(result.systemName)) continue;
    bySystem.set(result.systemName, result);
  }

  // Consultar las fuentes en paralelo para que varias páginas lentas no sumen
  // sus tiempos de espera. Se conserva el orden original al procesar respuestas.
  const sourceResponses = await Promise.all(
    SOURCES.map(async (url) => {
      try {
        return { url, html: await fetchText(url, 8000), error: null as string | null };
      } catch (e: unknown) {
        return { url, html: null, error: errorMessage(e) };
      }
    })
  );

  for (const response of sourceResponses) {
    if (response.error || response.html === null) {
      const sourceError = `${response.url}: ${response.error || "Sin respuesta"}`;
      if (response.url.includes("loteriasdominicanas.com") && /HTTP 403/.test(response.error || "")) {
        // Esta fuente bloquea fetch directo; se comprueba también con Playwright
        // antes de informar que la fuente no está disponible.
        deferred403Errors.push(sourceError);
      } else {
        errors.push(sourceError);
      }
      continue;
    }
    const parsed = parseGenericHtml(response.html, response.url, requestedDate);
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
    (n) => !bySystem.has(n) && /leidsa|nacional|loteka|real|gana|florida|jersey|georgia|new york/i.test(n)
  );
  if (missingCritical.length > 0) {
    try {
      const pw = await scrapeWithPlaywrightOptional(missingCritical, requestedDate);
      for (const r of pw.results) {
        if (!bySystem.has(r.systemName)) bySystem.set(r.systemName, r);
      }
      errors.push(...pw.errors);
      const missingDominicanAfterFallback = missingCritical.filter(
        (name) => /leidsa|nacional|loteka|real|gana|primera|suerte|lotedom|king|anguila|haiti/i.test(name) && !bySystem.has(name)
      );
      if (deferred403Errors.length && missingDominicanAfterFallback.length) {
        errors.push(
          `${deferred403Errors[0]} (acceso bloqueado; Playwright tampoco obtuvo resultados para: ${missingDominicanAfterFallback.join(", ")})`
        );
      }
    } catch (e: unknown) {
      errors.push(`playwright: ${errorMessage(e)}`);
      errors.push(...deferred403Errors);
    }
  } else if (deferred403Errors.length && missingCritical.some((name) => /leidsa|nacional|loteka|real|gana|primera|suerte|lotedom|king|anguila|haiti/i.test(name))) {
    errors.push(...deferred403Errors);
  }

  return {
    results: Array.from(bySystem.values()),
    errors,
    scrapedAt: new Date().toISOString(),
    diagnostics: { enLoteriaUnmappedLabels: enlo.unmappedLabels },
  };
}

/**
 * Playwright opcional: solo si está instalado `playwright` en node_modules.
 * No es dependencia obligatoria; si no está, se ignora en silencio.
 */
async function scrapeWithPlaywrightOptional(
  systemNames: string[],
  requestedDate: string
): Promise<{ results: ScrapedResult[]; errors: string[] }> {
  const errors: string[] = [];
  const results: ScrapedResult[] = [];
  let browser: Browser;
  try {
    const playwright = await import("playwright");
    browser = await playwright.chromium.launch({ headless: true });
  } catch (e: unknown) {
    return { results, errors: [`No se pudo iniciar Playwright/Chromium: ${errorMessage(e)}`] };
  }

  try {
    const page = await browser.newPage();
    const urls: string[] = [];
    if (systemNames.some((n) => /leidsa|nacional|loteka|real|gana|primera|suerte|lotedom|king|anguila|haiti/i.test(n))) {
      urls.push("https://loterias.do/", "https://www.leidsa.com/", "https://loteriasdominicanas.com/");
    }
    if (systemNames.some((n) => /new york/i.test(n))) urls.push("https://nylottery.ny.gov/es/live-drawings/");
    if (systemNames.some((n) => /florida/i.test(n))) urls.push("https://floridalottery.com/es/games/winning-numbers");
    if (systemNames.some((n) => /new jersey/i.test(n))) urls.push("https://www.lotteryusa.com/new-jersey/");
    if (systemNames.some((n) => /georgia/i.test(n))) urls.push("https://www.galottery.com/en-us/winning-numbers.html");

    for (const url of urls) {
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 7000 });
        await page.waitForTimeout(400);
        const html = await page.content();
        const parsed = parseGenericHtml(html, url + "#pw", requestedDate);
        for (const r of parsed) {
          if (systemNames.length && !systemNames.includes(r.systemName)) continue;
          if (!results.some((x) => x.systemName === r.systemName)) {
            results.push({ ...r, confidence: "high", source: url + " (playwright)" });
          }
        }
      } catch (e: unknown) {
        errors.push(`pw ${url}: ${errorMessage(e)}`);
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
