// Downloads what a stock's split needs: its own prices, its market's and its sector's.
import { splitDays, withDividends, type DaySplit } from "./attribution";
import { benchmarksFor, type Benchmarks } from "./benchmarks";
import { fetchDailyHistory, formatYahooSymbol, type Dividend } from "./services/yahooFinance";
import type { Stock } from "./stocks";

export type MoveSplit =
  | { status: "loading" | "failed" | "fund" | "too-new" }
  | { status: "ready"; days: DaySplit[]; benchmarks: Benchmarks; dividends: Dividend[] };

/** `countsDividends` splits what a shareholder earned, not just what the price did. */
export async function loadSplit(stock: Stock, range: "2y" | "10y" = "2y", countsDividends = false): Promise<MoveSplit> {
  const benchmarks = benchmarksFor(stock);
  if (!benchmarks) return { status: "fund" };
  const symbols = [formatYahooSymbol(stock.symbol, stock.sector, stock.currency), benchmarks.market.symbol, ...(benchmarks.sector ? [benchmarks.sector.symbol] : [])];
  const histories = await Promise.all(symbols.map((symbol) => fetchDailyHistory(symbol, range)));
  const [closes, market, sector = []] = histories.map((history) => (countsDividends ? withDividends(history.closes, history.dividends) : history.closes));
  // Without the sector's fund, its part would quietly land on the company
  if (closes.length === 0 || market.length === 0 || (benchmarks.sector && sector.length === 0)) return { status: "failed" };
  const withSector = sector.length > 0 ? splitDays(closes, market, sector) : [];
  const marketOnly = splitDays(closes, market);
  if (marketOnly.length === 0) return { status: "too-new" };
  // A sector fund younger than the stock can't explain the days before it existed
  const days = [...marketOnly.filter((day) => withSector.length === 0 || day.date < withSector[0].date), ...withSector];
  return { status: "ready", days, benchmarks: withSector.length > 0 ? benchmarks : { market: benchmarks.market }, dividends: histories[0].dividends };
}
