// Downloads what a stock's split needs: its own prices, its market's and its sector's.
import { splitDays, type DaySplit } from "./attribution";
import { benchmarksFor, type Benchmarks } from "./benchmarks";
import { fetchDailyCloses, formatYahooSymbol } from "./services/yahooFinance";
import type { Stock } from "./stocks";

export type MoveSplit =
  | { status: "loading" | "failed" | "fund" | "too-new" }
  | { status: "ready"; days: DaySplit[]; benchmarks: Benchmarks };

export async function loadSplit(stock: Stock, range: "2y" | "10y" = "2y"): Promise<MoveSplit> {
  const benchmarks = benchmarksFor(stock);
  if (!benchmarks) return { status: "fund" };
  const [closes, market, sector] = await Promise.all([
    fetchDailyCloses(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), range),
    fetchDailyCloses(benchmarks.market.symbol, range),
    benchmarks.sector ? fetchDailyCloses(benchmarks.sector.symbol, range) : [],
  ]);
  if (closes.length === 0 || market.length === 0) return { status: "failed" };
  const withSector = sector.length > 0 ? splitDays(closes, market, sector) : [];
  const marketOnly = splitDays(closes, market);
  if (marketOnly.length === 0) return { status: "too-new" };
  // A sector fund younger than the stock can't explain the days before it existed
  const days = [...marketOnly.filter((day) => withSector.length === 0 || day.date < withSector[0].date), ...withSector];
  return { status: "ready", days, benchmarks: withSector.length > 0 ? benchmarks : { market: benchmarks.market } };
}
