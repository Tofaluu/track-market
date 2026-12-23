// The portfolio's history, split day by day and holding by holding, for whichever screens show it.
import { computed, effect, signal } from "@preact/signals";
import { splitDays, type DailyClose } from "./attribution";
import { isBroadFund, isFund } from "./benchmarks";
import type { Trade } from "./ledger";
import { loadSplit } from "./loadSplit";
import { holdingHistory, sameMoneyIn, totalOf, type HoldingDay } from "./portfolioMove";
import { fetchDailyCloses, fetchDailyHistory, formatYahooSymbol } from "./services/yahooFinance";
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
type Range = "2y" | "10y";

const stockOf = (symbol: string) => store.stocks.peek().find((listed) => listed.symbol === symbol) ?? stockFromSymbol(symbol);
const historyOf = (stock: Stock, range: Range) => fetchDailyHistory(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), range);

async function daysOf(stock: Stock, closes: DailyClose[], range: Range) {
  if (isBroadFund(stock)) return [];
  if (!isFund(stock)) {
    const split = await loadSplit(stock, range);
    return split.status === "ready" ? split.days : [];
  }
  // A narrow fund is its sector, so whatever the market doesn't explain is the sector's
  const market = await fetchDailyCloses(MARKET_FUNDS[getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency)], range);
  return market.length > 0 ? splitDays(closes, market).map((day) => ({ ...day, sector: day.own, own: 0 })) : [];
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
  const stocks = [...new Set(trades.map((trade) => trade.symbol))].map(stockOf);
  const [usdToCad, fund, histories] = await Promise.all([
    fetchDailyCloses("USDCAD=X", range),
    fetchDailyCloses(formatYahooSymbol(YARDSTICK), range),
    Promise.all(stocks.map((stock) => historyOf(stock, range))),
  ]);
  if (request !== latest) return;

  const splits = Object.fromEntries(stocks.flatMap((stock, i) => (histories[i].splits.length > 0 ? [[stock.symbol, histories[i].splits]] : [])));
  const known = store.splits.peek();
  if (Object.keys(splits).some((symbol) => JSON.stringify(splits[symbol]) !== JSON.stringify(known[symbol]))) {
    // Restates the trades, which brings us back here
    store.splits.value = { ...known, ...splits };
    if (store.trades.peek() !== trades) return;
  }

  if (usdToCad.length === 0 || histories.some((history) => history.closes.length === 0)) {
    // One missing price would make every total wrong, so show nothing new instead
    if (moves.peek()?.trades !== trades) moves.value = { trades, result: "failed" };
    return;
  }
  const holdings = await Promise.all(
    stocks.map(async (stock, i) => {
      const { closes } = histories[i];
      const history = holdingHistory(
        {
          trades: trades.filter((trade) => trade.symbol === stock.symbol),
          closes,
          days: await daysOf(stock, closes, range),
          isUsd: getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency) === "USD",
          isBroadFund: isBroadFund(stock),
        },
        usdToCad,
      );
      return { stock, history };
    }),
  );
  if (request !== latest) return;

  const gained = new Map<string, number>();
  for (const { history } of holdings) for (const day of history) gained.set(day.date, (gained.get(day.date) ?? 0) + totalOf(day));
  const dates = [...gained.keys()].sort();
  const start = store.startingCash.peek();
  let value = start;
  const values = dates.map((date) => (value += gained.get(date)!));
  const yardstick = fund.length > 0 ? sameMoneyIn(fund, trades, dates).map((gain) => start + gain) : [];
  moves.value = { trades, result: { holdings, dates, values, yardstick } };
}

/** Recalculates after every trade and every round of quotes. */
export function keepPortfolioFresh(): () => void {
  return effect(() => {
    store.trades.value;
    store.lastQuotesAt.value;
    if (!store.isAccountLoading.value) void refreshPortfolio();
  });
}
