// A made-up market: the same prices every run, so tests can check exact numbers without Yahoo.
import { test as base, type Page } from "@playwright/test";

export const NOW = new Date("2026-12-22T21:30:00Z");
const DAY = 86_400;
const DAYS = 500;

/** The latest close and the one before are fixed; everything earlier wanders with the market. */
const SPECIAL: Record<string, { last: number; before: number }> = {
  SPY: { last: 594, before: 600 },
  SMH: { last: 294, before: 300 },
  NVDA: { last: 120, before: 150 },
  "USDCAD=X": { last: 1.4, before: 1.4 },
};

function random(seed: string) {
  let state = [...seed].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 2147483647, 7);
  return () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5;
}

function closesOf(symbol: string): number[] {
  const { last, before } = SPECIAL[symbol] ?? { last: 101, before: 100 };
  const [own, market] = [random(symbol), random("market")];
  const isCurrency = symbol.includes("=");
  const closes = [last, before];
  for (let i = 2; i < DAYS; i++) closes.push(closes[i - 1] / (1 + (isCurrency ? own() * 0.004 : market() * 0.02 + own() * 0.01)));
  return closes.reverse();
}

function chart(symbol: string, params: URLSearchParams) {
  const closes = closesOf(symbol);
  const end = Date.parse("2026-12-22T14:30:00Z") / 1000;
  let [timestamp, close]: [number[], (number | null)[]] = [closes.map((_, i) => end - (DAYS - 1 - i) * DAY), closes];
  const count = { "1mo": 21, "6mo": 126, "1y": 252 }[params.get("range") ?? ""] ?? DAYS;
  let start = closes[DAYS - 1 - count] ?? closes[0];
  if (params.get("interval") === "5m" || !params.has("range")) {
    timestamp = Array.from({ length: 78 }, (_, i) => end + i * 300);
    close = timestamp.map((_, i) => closes[DAYS - 2] + ((closes[DAYS - 1] - closes[DAYS - 2]) * (i + 1)) / 78);
    start = closes[DAYS - 2];
  } else {
    timestamp = timestamp.slice(-count);
    // Yahoo leaves the newest day blank until the next morning
    close = [...close.slice(-count, -1), null];
  }
  const meta = {
    regularMarketPrice: closes[DAYS - 1],
    regularMarketTime: Date.parse("2026-12-22T21:00:00Z") / 1000,
    chartPreviousClose: start,
    exchangeTimezoneName: "America/New_York",
    currency: symbol.endsWith(".TO") ? "CAD" : "USD",
    longName: symbol,
  };
  // One company pays its shareholders, on a day every test can count on
  const events = symbol === "KO" ? { dividends: { a: { amount: 0.5, date: end - 30 * DAY } } } : undefined;
  return { chart: { result: [{ meta, timestamp, events, indicators: { quote: [{ close }] } }] } };
}

const TOYOTA = { symbol: "TM", exchange: "NYQ", exchDisp: "NYSE", quoteType: "EQUITY", longname: "Toyota Motor Corporation", industryDisp: "Auto Manufacturers", sectorDisp: "Consumer Cyclical" };
const STORY = { title: "Nvidia sinks after warning on sales", publisher: "Example News", link: "https://example.com/story", providerPublishTime: NOW.getTime() / 1000 - 7200, relatedTickers: ["NVDA"] };

export async function openApp(page: Page, path = "/", { offline = false } = {}) {
  await page.clock.setFixedTime(NOW);
  await page.route(/^https?:\/\/(?!localhost:4405)/, (route) => route.abort());
  await page.route("**/api/yahoo/**", (route) => {
    if (offline) return route.abort();
    const url = new URL(route.request().url());
    if (url.pathname.includes("/finance/search")) {
      const query = url.searchParams.get("q")!.toLowerCase();
      return route.fulfill({ json: { quotes: "toyota".startsWith(query) ? [TOYOTA] : [], news: query === "nvda" ? [STORY] : [] } });
    }
    return route.fulfill({ json: chart(decodeURIComponent(url.pathname.split("/").pop()!), url.searchParams) });
  });
  await page.goto(path);
}

/** Every test fails on an uncaught error in the page. */
export const test = base.extend<{ noErrors: void }>({
  noErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await use();
      if (errors.length > 0) throw new Error(`Errors in the page: ${errors.join("; ")}`);
    },
    { auto: true },
  ],
});
export { expect } from "@playwright/test";
