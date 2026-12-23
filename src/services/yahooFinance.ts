// Quotes, price history, company search and headlines from Yahoo Finance.
import { roundPrice } from "../ledger";
import type { DailyClose } from "../attribution";
import { getStockExpectedCurrency, type Currency } from "../stocks";

/** The app's symbol in Yahoo's format: Toronto listings end in ".TO". */
export function formatYahooSymbol(symbol: string, sector?: string, currency?: string): string {
  const clean = symbol.trim().toUpperCase();
  if (clean.endsWith(".US")) return clean.slice(0, -3);
  if (/\.(TO|V|NE|CN)$/.test(clean)) return clean;
  return getStockExpectedCurrency(clean, sector, currency) === "CAD" ? `${clean}.TO` : clean;
}

/** Yahoo sends no CORS headers, so requests go through a small Cloudflare Worker that adds them. */
export const YAHOO_PROXY_BASE = "https://yahoo-proxy.samohtliu.workers.dev";

function endpointsFor(queryPath: string): string[] {
  const local = `/api/yahoo${queryPath}`;
  const proxy = `${YAHOO_PROXY_BASE}${queryPath}`;
  const direct = `https://query1.finance.yahoo.com${queryPath}`;
  const isLocal = typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname);
  return isLocal ? [local, proxy, direct] : [proxy, direct];
}

/** Asks each endpoint in turn and returns the first reply `pick` can use. */
async function fetchFirst<T>(queryPath: string, timeoutMs: number, pick: (body: any) => T | null | undefined): Promise<T | null> {
  for (const url of endpointsFor(queryPath)) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: "application/json" } });
      // Not finding a company is an answer too
      if (!response.ok && response.status !== 404) continue;
      const picked = pick(await response.json());
      if (picked) return picked;
    } catch {
      // Try the next endpoint
    }
  }
  return null;
}

const fetchChart = (yahooSymbol: string, query: string, timeoutMs: number, onAnswer?: () => void) =>
  fetchFirst(`/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?${query}`, timeoutMs, (body) => {
    onAnswer?.();
    const result = body?.chart?.result?.[0];
    return result?.meta ? result : null;
  });

const cents = (value: number) => Number(value.toFixed(2));
const centsOr = (value: unknown) => (typeof value === "number" ? roundPrice(value) : undefined);

export type Quote = {
  price: number;
  change: number;
  percentChange: number;
  dayHigh?: number;
  dayLow?: number;
  currency?: string;
  name?: string;
};

export async function fetchQuote(symbol: string, sector?: string, currency?: string): Promise<Quote | null> {
  const meta = (await fetchChart(formatYahooSymbol(symbol, sector, currency), "interval=1d", 4000))?.meta;
  if (typeof meta?.regularMarketPrice !== "number") return null;

  const price = meta.regularMarketPrice;
  const previousClose = meta.chartPreviousClose ?? price;
  const change = price - previousClose;
  return {
    price: roundPrice(price),
    change: roundPrice(change),
    percentChange: cents(meta.regularMarketChangePercent ?? (previousClose > 0 ? (change / previousClose) * 100 : 0)),
    dayHigh: centsOr(meta.regularMarketDayHigh),
    dayLow: centsOr(meta.regularMarketDayLow),
    currency: meta.currency,
    name: meta.longName ?? meta.shortName,
  };
}

/** Quotes by symbol. Any that fail are left out. */
export async function fetchQuotes(stocks: { symbol: string; sector?: string; currency?: string }[]): Promise<Record<string, Quote>> {
  const quotes = await Promise.all(stocks.map((stock) => fetchQuote(stock.symbol, stock.sector, stock.currency)));
  return Object.fromEntries(stocks.flatMap((stock, i) => (quotes[i] ? [[stock.symbol, quotes[i]]] : [])));
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** The trading day a Yahoo timestamp falls on, as YYYY-MM-DD. Currencies are dated in London, not New York. */
export function tradingDay(timestamp: number, timeZone = "America/New_York"): string {
  let format = dayFormats.get(timeZone);
  if (!format) dayFormats.set(timeZone, (format = new Intl.DateTimeFormat("en-CA", { timeZone })));
  return format.format(timestamp * 1000);
}

type Tick = { timestamp: number; price: number };

/** The day before the newest one, when Yahoo has left it blank. It can stay so for hours after the market opens. */
function blankDay(result: any): string | null {
  const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];
  const at = (result?.timestamp?.length ?? 0) - 2;
  return at >= 0 && typeof closes[at] !== "number" ? tradingDay(result.timestamp[at], result.meta.exchangeTimezoneName) : null;
}

const closesBefore = new Map<string, Promise<number | null>>();
/** The close before today's trading. A closed day's price won't change, so it's only asked for once. */
function closeOfBlankDay(yahooSymbol: string, day: string): Promise<number | null> {
  const key = `${yahooSymbol}:${day}`;
  const known = closesBefore.get(key);
  if (known) return known;
  const close = fetchChart(yahooSymbol, "range=1d&interval=5m", 6000).then((result) => {
    const found = result?.meta.previousClose ?? result?.meta.chartPreviousClose;
    if (typeof found === "number" && found > 0) return found;
    closesBefore.delete(key);
    return null;
  });
  closesBefore.set(key, close);
  return close;
}

/**
 * The prices in a chart reply, with the latest one added when Yahoo has left it blank, as it does until the next morning.
 * `closeOn` knows the closes of other days it left blank.
 */
function ticksOf(result: any, isDaily: boolean, closeOn?: (day: string) => number | null | undefined): Tick[] {
  const closes: (number | null)[] = result.indicators?.quote?.[0]?.close ?? [];
  const ticks: Tick[] = ((result.timestamp ?? []) as number[]).flatMap((timestamp, i) => {
    const price = closes[i] ?? closeOn?.(tradingDay(timestamp, result.meta.exchangeTimezoneName));
    return typeof price === "number" && price > 0 ? [{ timestamp, price }] : [];
  });
  const { regularMarketPrice: price, regularMarketTime: timestamp } = result.meta;
  if (!isDaily || typeof price !== "number" || typeof timestamp !== "number") return ticks;
  const last = ticks[ticks.length - 1];
  const dayOf = (time: number) => tradingDay(time, result.meta.exchangeTimezoneName);
  if (last && dayOf(last.timestamp) >= dayOf(timestamp)) last.price = price;
  else ticks.push({ timestamp, price });
  return ticks;
}

export type Timeframe = "1D" | "5D" | "1M" | "6M" | "1Y" | "5Y" | "All";

export type ChartPoint = { timestamp: number; dateStr: string; timeStr: string; price: number };

export type PriceChart = {
  /** The last close before the chart begins, which every change on it is measured from */
  startingClose: number;
  currentPrice: number;
  dayHigh?: number;
  dayLow?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  volume?: number;
  points: ChartPoint[];
};

const CHART_QUERIES: Record<Timeframe, string> = {
  "1D": "range=1d&interval=5m",
  "5D": "range=5d&interval=15m",
  "1M": "range=1mo&interval=1d",
  "6M": "range=6mo&interval=1d",
  "1Y": "range=1y&interval=1d",
  "5Y": "range=5y&interval=1d",
  All: "range=max&interval=1mo",
};

export async function fetchPriceChart(symbol: string, timeframe: Timeframe, sector?: string, currency?: string): Promise<PriceChart | null> {
  const yahooSymbol = formatYahooSymbol(symbol, sector, currency);
  const [result, daily] = await Promise.all([
    fetchChart(yahooSymbol, CHART_QUERIES[timeframe], 6000),
    timeframe === "1D" || timeframe === "All" ? [] : fetchDailyCloses(yahooSymbol, timeframe === "5Y" ? "10y" : "2y"),
  ]);
  if (!result) return null;
  const isIntraday = timeframe === "1D" || timeframe === "5D";
  const hasYear = timeframe === "1Y" || timeframe === "5Y" || timeframe === "All";

  const { meta } = result;
  const ticks = ticksOf(result, !isIntraday, isIntraday ? undefined : (day) => daily.find(({ date }) => date === day)?.close);
  // For Toronto listings Yahoo gives the first day's own close here instead of the one before it
  const firstDay = ticks[0] && tradingDay(ticks[0].timestamp, meta.exchangeTimezoneName);
  const closeBefore = daily.filter((day) => day.date < firstDay).pop();
  // Every change is measured from that close, so the line starts there
  if (closeBefore && !isIntraday) ticks.unshift({ timestamp: Date.parse(`${closeBefore.date}T17:00:00Z`) / 1000, price: closeBefore.close });
  const points = ticks.map(({ timestamp, price }) => {
    const date = new Date(timestamp * 1000);
    return {
      timestamp,
      price: roundPrice(price),
      timeStr: date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }),
      dateStr: date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: hasYear ? "numeric" : undefined,
        timeZone: "America/New_York",
      }),
    };
  });
  if (points.length === 0) return null;

  return {
    // Nothing came before the first month a stock traded, whatever Yahoo says
    startingClose: timeframe === "All" ? points[0].price : (closeBefore?.close ?? (meta.chartPreviousClose || points[0].price)),
    currentPrice: meta.regularMarketPrice || points[points.length - 1].price,
    dayHigh: centsOr(meta.regularMarketDayHigh),
    dayLow: centsOr(meta.regularMarketDayLow),
    fiftyTwoWeekHigh: centsOr(meta.fiftyTwoWeekHigh),
    fiftyTwoWeekLow: centsOr(meta.fiftyTwoWeekLow),
    volume: meta.regularMarketVolume,
    points,
  };
}

/** `ratio` shares for each one held before `date`: 10 for a 10-for-1 split. */
export type StockSplit = { date: string; ratio: number };
/** Paid per share, in the stock's own currency, to whoever held it before `date`. */
export type Dividend = { date: string; amount: number };
/** `spinOffs` handed holders shares in another company. Yahoo writes them as splits, though nobody's share count changed. */
export type DailyHistory = { closes: DailyClose[]; splits: StockSplit[]; spinOffs: StockSplit[]; dividends: Dividend[]; /** Yahoo couldn't be reached, which says nothing about the company */ isUnanswered?: boolean; /** Left out for Canadian receipts, which carry the name of the US company */ name?: string };

const CANADIAN_LISTING = /\.(TO|V|NE|CN)$/;
const divisor = (a: number, b: number): number => (b ? divisor(b, a % b) : a);
/** Real splits are 10:1, 3:2 or 1:8. A spin-off comes out as something like 1253:1000. */
const isRealSplit = (to: number, from: number) => Math.min(to, from) / divisor(to, from) <= 20;

/** What one of Yahoo's "splits" really was. Each part is 1 when it didn't happen. */
export function partsOfSplit(to: number, from: number, isCanadian: boolean): { split: number; spinOff: number; merged: number } {
  const ratio = to / from;
  if (isRealSplit(to, from)) return { split: ratio, spinOff: 1, merged: 1 };
  if (ratio > 1) return { split: 1, spinOff: ratio, merged: 1 };
  // Canadian funds pay some dividends in new units and merge them away at once, written as 994:1000
  if (isCanadian && ratio > 0.9) return { split: 1, spinOff: 1, merged: ratio };
  // A reverse split and a spin-off on one day come as one number: Honeywell's 1907:2000 was 1-for-2 and 1.907
  const mergedInto = Math.floor(1 / ratio) + 1;
  return { split: 1 / mergedInto, spinOff: ratio * mergedInto, merged: 1 };
}

/** Yahoo restates a receipt's Toronto prices for a split, but only lists the split itself under its other exchange. */
const splitsOfReceipt = async (yahooSymbol: string) =>
  yahooSymbol.endsWith(".TO") ? Object.values<any>((await fetchChart(yahooSymbol.replace(/TO$/, "NE"), "range=10y&interval=1d&events=split", 8000))?.events?.splits ?? {}) : [];

const dailyCache = new Map<string, { at: number; history: Promise<DailyHistory> }>();
const DAILY_CACHE_MS = 60_000;

/** Daily closes by Yahoo symbol (so `RY.TO`, not `RY`), oldest first. The last one is the latest price. */
export const fetchDailyCloses = async (yahooSymbol: string, range: "2y" | "10y") => (await fetchDailyHistory(yahooSymbol, range)).closes;

/** The same with stock splits and dividends. Yahoo has already restated everything before a split in today's shares. */
export function fetchDailyHistory(yahooSymbol: string, range: "2y" | "10y"): Promise<DailyHistory> {
  const key = `${yahooSymbol}:${range}`;
  const cached = dailyCache.get(key);
  if (cached && Date.now() - cached.at < DAILY_CACHE_MS) return cached.history;

  const isCanadian = CANADIAN_LISTING.test(yahooSymbol);
  let wasAnswered = false;
  const history = fetchChart(yahooSymbol, `range=${range}&interval=1d&events=split%7Cdiv`, 8000, () => (wasAnswered = true)).then(async (result) => {
    const blank = blankDay(result);
    const blankClose = blank && (await closeOfBlankDay(yahooSymbol, blank));
    const isReceipt = /\bCDR\b/.test(result?.meta.shortName ?? "");
    const dayOf = (timestamp: number) => tradingDay(timestamp, result.meta.exchangeTimezoneName);
    const byDay = new Map(result ? ticksOf(result, true, (day) => (day === blank ? blankClose || null : null)).map((tick) => [dayOf(tick.timestamp), tick.price]) : []);
    // A failed download must not be remembered as "no history"
    if (byDay.size === 0) dailyCache.delete(key);
    const changes = [...Object.values<any>(result?.events?.splits ?? {}), ...(isReceipt ? await splitsOfReceipt(yahooSymbol) : [])].map((split) => ({
      date: dayOf(split.date),
      ...partsOfSplit(split.numerator, split.denominator, isCanadian),
    }));
    const only = (part: "split" | "spinOff") => changes.filter((change) => change[part] !== 1).map((change) => ({ date: change.date, ratio: change[part] }));
    const unmerged = (date: string, amount: number) => changes.reduce((sum, { date: on, merged }) => (on > date ? sum * merged : sum), amount);
    const spinOffs = only("spinOff");
    const paidOut = Object.values<any>(result?.events?.dividends ?? {}).map((paid) => ({ date: dayOf(paid.date), amount: Number(paid.amount) }));
    // Dividends from before a spin-off are lowered with the prices, which leaves odd fractions of a cent. AT&T's weren't.
    const beforeSpinOff = paidOut.filter((paid) => spinOffs.some((spinOff) => spinOff.date > paid.date));
    const wereLeftAlone = beforeSpinOff.every(({ amount }) => Math.abs(amount * 1000 - Math.round(amount * 1000)) < 1e-6);
    const lowered = (date: string, amount: number) => (wereLeftAlone ? spinOffs.reduce((sum, spinOff) => (spinOff.date > date ? sum / spinOff.ratio : sum), amount) : amount);
    const dividends = paidOut
      .map(({ date, amount }) => ({ date, amount: lowered(date, unmerged(date, amount)) }))
      .filter((paid) => paid.amount > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    return { closes: [...byDay].map(([date, close]) => ({ date, close: unmerged(date, close) })), splits: only("split"), spinOffs, dividends, ...(!wasAnswered && { isUnanswered: true }), name: isReceipt ? undefined : result?.meta.longName };
  });
  dailyCache.set(key, { at: Date.now(), history });
  return history;
}

/** Every split a stock has ever had, for trades older than the daily prices go. Null when they can't be loaded. */
export async function fetchAllSplits(yahooSymbol: string): Promise<StockSplit[] | null> {
  const result = await fetchChart(yahooSymbol, "range=max&interval=3mo&events=split", 8000);
  if (!result) return null;
  return Object.values<any>(result.events?.splits ?? {})
    .map((split) => ({ date: tradingDay(split.date, result.meta.exchangeTimezoneName), ratio: partsOfSplit(split.numerator, split.denominator, CANADIAN_LISTING.test(yahooSymbol)).split }))
    .filter((split) => split.ratio !== 1);
}

export type Listing = { symbol: string; name: string; sector: string; exchange: string; currency: Currency };

const CANADIAN_EXCHANGES = new Set(["TOR", "VAN", "NEO", "CNQ"]);
const US_EXCHANGES = new Set(["NYQ", "NMS", "NGM", "NCM", "PCX", "ASE", "BTS", "NAS", "PNK", "OQX", "OQB", "OID"]);

/** The app writes the best known Toronto listings without ".TO", so a US stock with the same letters gets ".US". */
export function appSymbol(yahooSymbol: string, isCanadian: boolean): string {
  const base = yahooSymbol.replace(/\.TO$/, "");
  const readsAsCanadian = !base.includes(".") && getStockExpectedCurrency(base) === "CAD";
  if (isCanadian) return readsAsCanadian ? base : yahooSymbol;
  return readsAsCanadian ? `${base}.US` : yahooSymbol;
}

/** US and Canadian stocks and funds matching a name or symbol, or null when Yahoo can't be reached. */
export async function searchListings(query: string, allowsTypos = false): Promise<Listing[] | null> {
  // Yahoo writes share classes with a dash: BRK-B
  const asYahoo = query.trim().replace(/^([a-z]{1,4})\.([a-c])$/i, "$1-$2");
  const quotes = await fetchFirst<any[]>(
    `/v1/finance/search?q=${encodeURIComponent(asYahoo)}&quotesCount=12&newsCount=0${allowsTypos ? "&enableFuzzyQuery=true" : ""}`,
    5000,
    (body) => body?.quotes,
  );
  return (
    quotes?.flatMap((quote) => {
      const isCanadian = CANADIAN_EXCHANGES.has(quote.exchange);
      if (!isCanadian && !US_EXCHANGES.has(quote.exchange)) return [];
      const isFund = quote.quoteType === "ETF" || quote.quoteType === "MUTUALFUND";
      if (quote.quoteType !== "EQUITY" && !isFund) return [];
      return {
        symbol: appSymbol(quote.symbol, isCanadian),
        // A Canadian receipt for a US share goes by the company's own name otherwise
        name: `${quote.longname ?? quote.shortname ?? quote.symbol}${/\bCDR\b/.test(quote.shortname ?? "") ? " (CDR)" : ""}`,
        sector: isFund ? "ETF" : [quote.industryDisp ?? quote.industry, quote.sectorDisp ?? quote.sector].filter(Boolean).join(" · "),
        exchange: quote.exchDisp ?? quote.exchange,
        currency: isCanadian ? ("CAD" as const) : ("USD" as const),
      };
    }) ?? null
  );
}

export type Headline = { title: string; publisher: string; link: string; publishedAt: number };

/** Recent headlines that name this company, newest first. Yahoo also tags it on general market stories, which are left out. */
export async function fetchHeadlines(yahooSymbol: string, company: string): Promise<Headline[]> {
  const news = await fetchFirst<any[]>(
    `/v1/finance/search?q=${encodeURIComponent(yahooSymbol)}&quotesCount=0&newsCount=10`,
    5000,
    (body) => body?.news,
  );
  const words = company.replace(/[^\p{L}\p{N}& ]/gu, " ").split(/\s+/);
  // "Royal Bank of Canada" needs two words to be told apart from other banks; "NVIDIA" needs one
  const name = words.slice(0, /^(royal|bank|national|general|united|canadian|american|first|the|goldman|morgan|walt|home|eli)$/i.test(words[0]) ? 2 : 1).join(" ").toLowerCase();
  const names = [name, `${yahooSymbol.split(".")[0].toLowerCase()} stock`];
  return (news ?? [])
    .filter((item) => names.some((text) => item.title?.toLowerCase().includes(text)))
    .filter((item) => item.relatedTickers?.includes(yahooSymbol) && /^https:\/\//.test(item.link))
    .map((item) => ({ title: item.title, publisher: item.publisher, link: item.link, publishedAt: item.providerPublishTime * 1000 }))
    .sort((a, b) => b.publishedAt - a.publishedAt);
}
