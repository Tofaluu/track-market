// The portfolio's history, split day by day and holding by holding, for whichever screens show it.
import { computed, effect, signal } from "@preact/signals";
import { splitDays, type DailyClose } from "./attribution";
import { benchmarksFor, isBroadFund, isFund } from "./benchmarks";
import { STARTING_CASH_CAD, type Trade } from "./ledger";
import { holdingHistory, sameMoneyIn, totalOf, type HoldingDay } from "./portfolioMove";
import { fetchDailyCloses, formatYahooSymbol } from "./services/yahooFinance";
import { store } from "./state";
import { getStockExpectedCurrency, type Stock } from "./stocks";
import { stockFromSymbol } from "./tickerDatabase";

/** What the same money would have done here is the yardstick: one fund that holds the whole world's stocks. */
export const YARDSTICK = "XEQT";

export type HoldingMoves = { stock: Stock; history: HoldingDay[] };
export type PortfolioMoves = {
  holdings: HoldingMoves[];
  /** Trading days since the first trade, oldest first */
  dates: string[];
  /** The account's value at the end of each of those days, in CAD */
  values: number[];
  /** What it would have been with the same money in the yardstick fund */
  yardstick: number[];
};

const moves = signal<{ trades: Trade[]; result: PortfolioMoves | "failed" } | null>(null);
/** null while loading. Never shows one account's numbers under another. */
export const portfolioMoves = computed(() => (moves.value?.trades === store.trades.value ? moves.value.result : null));

const MARKET_FUNDS = { USD: "SPY", CAD: "XIC.TO" };

async function loadHolding(symbol: string, trades: Trade[], usdToCad: DailyClose[], range: "2y" | "10y"): Promise<HoldingMoves | null> {
  const stock = store.stocks.peek().find((listed) => listed.symbol === symbol) ?? stockFromSymbol(symbol);
  const currency = getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency);
  const broad = isBroadFund(stock);
  const benchmarks = benchmarksFor(stock) ?? { market: { symbol: MARKET_FUNDS[currency], name: "" }, sector: undefined };
  const [closes, market, sector] = await Promise.all([
    fetchDailyCloses(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), range),
    broad ? [] : fetchDailyCloses(benchmarks.market.symbol, range),
    benchmarks.sector ? fetchDailyCloses(benchmarks.sector.symbol, range) : [],
  ]);
  if (closes.length === 0) return null;
  let days = market.length > 0 ? splitDays(closes, market, sector.length > 0 ? sector : undefined) : [];
  // A narrow fund is its sector, so whatever the market doesn't explain is the sector's
  if (isFund(stock)) days = days.map((day) => ({ ...day, sector: day.own, own: 0 }));
  return { stock, history: holdingHistory({ trades, closes, days, isUsd: currency === "USD", isBroadFund: broad }, usdToCad) };
}

let latest = 0;

export async function refreshPortfolio() {
  const request = ++latest;
  const trades = store.trades.peek();
  if (trades.length === 0) {
    moves.value = { trades, result: { holdings: [], dates: [], values: [], yardstick: [] } };
    return;
  }
  const firstTrade = trades.reduce((first, trade) => (trade.created_at < first ? trade.created_at : first), trades[0].created_at);
  // A split needs a year of prices before the first day it explains
  const range = Date.now() - Date.parse(firstTrade) > 360 * 86_400_000 ? "10y" : "2y";
  const symbols = [...new Set(trades.map((trade) => trade.symbol))];
  const [usdToCad, fund] = await Promise.all([fetchDailyCloses("USDCAD=X", range), fetchDailyCloses(formatYahooSymbol(YARDSTICK), range)]);
  const holdings = await Promise.all(symbols.map((symbol) => loadHolding(symbol, trades.filter((trade) => trade.symbol === symbol), usdToCad, range)));
  if (request !== latest) return;

  const complete = holdings.filter((holding) => holding !== null);
  if (complete.length < holdings.length || usdToCad.length === 0) {
    // One missing price would make every total wrong, so show nothing new instead
    if (moves.peek()?.trades !== trades) moves.value = { trades, result: "failed" };
    return;
  }

  const gained = new Map<string, number>();
  for (const { history } of complete) for (const day of history) gained.set(day.date, (gained.get(day.date) ?? 0) + totalOf(day));
  const dates = [...gained.keys()].sort();
  let value = STARTING_CASH_CAD;
  const values = dates.map((date) => (value += gained.get(date)!));
  const yardstick = fund.length > 0 ? sameMoneyIn(fund, trades, dates).map((gain) => STARTING_CASH_CAD + gain) : [];
  moves.value = { trades, result: { holdings: complete, dates, values, yardstick } };
}

/** Recalculates after every trade and every round of quotes. */
export function keepPortfolioFresh(): () => void {
  return effect(() => {
    store.trades.value;
    store.lastQuotesAt.value;
    if (!store.isAccountLoading.value) void refreshPortfolio();
  });
}
