// What a first-time visitor sees: a made-up portfolio, bought at the real prices of about six months ago.
import { benchmarksFor } from "./benchmarks";
import { roundCents, type Trade } from "./ledger";
import { fetchDailyCloses, formatYahooSymbol } from "./services/yahooFinance";
import { lookup } from "./portfolioMove";
import { stockFromSymbol } from "./tickerDatabase";

/** Dollars (CAD) put into each on the first day. */
const PURCHASES: [symbol: string, cad: number][] = [
  ["XEQT", 28_000],
  ["NVDA", 18_000],
  ["RY", 14_000],
  ["AAPL", 13_000],
  ["SHOP", 11_000],
  ["XOM", 10_000],
];
export const SAMPLE_SYMBOLS = PURCHASES.map(([symbol]) => symbol);

const HELD_FOR_DAYS = 182;

export async function buildSampleTrades(now = new Date()): Promise<Trade[] | null> {
  const start = new Date(now.getTime() - HELD_FOR_DAYS * 86_400_000).toISOString().slice(0, 10);
  const [usdToCad, ...prices] = await Promise.all([
    fetchDailyCloses("USDCAD=X", "2y"),
    ...SAMPLE_SYMBOLS.map((symbol) => fetchDailyCloses(formatYahooSymbol(symbol), "2y")),
    // Asked for now so the first explanation is ready sooner
    ...SAMPLE_SYMBOLS.flatMap((symbol) => {
      const benchmarks = benchmarksFor(stockFromSymbol(symbol));
      return benchmarks ? [benchmarks.market, benchmarks.sector].flatMap((fund) => (fund ? [fetchDailyCloses(fund.symbol, "2y")] : [])) : [];
    }),
  ]);
  if (usdToCad.length === 0 || prices.slice(0, PURCHASES.length).some((closes) => closes.length === 0)) return null;

  return PURCHASES.map(([symbol, cad], i) => {
    const day = prices[i].find((close) => close.date >= start) ?? prices[i][prices[i].length - 1];
    const rate = stockFromSymbol(symbol).currency === "CAD" ? 1 : lookup(usdToCad)(day.date);
    const price = roundCents(day.close * rate);
    return {
      id: `sample-${symbol}`,
      created_at: `${day.date}T20:00:00.000Z`,
      symbol,
      trade_type: "BUY",
      quantity: Math.floor(cad / price),
      price,
    };
  });
}
