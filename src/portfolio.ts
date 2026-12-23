// The portfolio's history, split day by day and holding by holding, for whichever screens show it.
import { computed, effect, signal } from "@preact/signals";
import { splitDays, type DailyClose, type DaySplit } from "./attribution";
import { isBroadFund, isFund } from "./benchmarks";
import { ratesBetween } from "./currency";
import { companyName } from "./format";
import type { Trade } from "./ledger";
import { loadSplit } from "./loadSplit";
import { holdingHistory, lookup, sameMoneyIn, totalOf, type HoldingDay } from "./portfolioMove";
import { fetchDailyCloses, fetchDailyHistory, formatYahooSymbol } from "./services/yahooFinance";
import { store } from "./state";
import { getStockExpectedCurrency, type Currency, type Stock } from "./stocks";
import { stockFromSymbol } from "./tickerDatabase";

const XEQT_SINCE = "2019-08-15";
/** What the same money would have done in one fund that holds the whole world's stocks. */
const yardstickFor = (currency: Currency, firstDay: string) =>
  currency === "CAD" && firstDay >= XEQT_SINCE ? ({ symbol: "XEQT", currency: "CAD" } as const) : ({ symbol: "VT", currency: "USD" } as const);

export type HoldingMoves = {
  stock: Stock;
  history: HoldingDay[];
  closes: DailyClose[];
  /** What a share is worth now, in the account's currency */
  latestPrice: number;
  days: DaySplit[];
  /** The name of what its sector part follows */
  sector?: string;
  isBroadFund: boolean;
};
export type PortfolioMoves = {
  holdings: HoldingMoves[];
  /** Trading days since the first trade, oldest first */
  dates: string[];
  /** The account's value at the end of each of those days */
  values: number[];
  /** What it would have been with the same money in the yardstick fund */
  yardstick: number[];
  yardstickName: string;
};

const moves = signal<{ trades: Trade[]; result: PortfolioMoves | "failed" } | null>(null);
/** null while loading. Never shows one account's numbers under another. */
export const portfolioMoves = computed(() => (moves.value?.trades === store.trades.value ? moves.value.result : null));

const MARKET_FUNDS = { USD: "SPY", CAD: "XIC.TO" };
type Range = "2y" | "10y";

const stockOf = (symbol: string) => store.stocks.peek().find((listed) => listed.symbol === symbol) ?? stockFromSymbol(symbol);
const historyOf = (stock: Stock, range: Range) => fetchDailyHistory(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), range);

async function splitOf(stock: Stock, closes: DailyClose[], range: Range): Promise<{ days: DaySplit[]; sector?: string }> {
  if (isBroadFund(stock)) return { days: [] };
  if (!isFund(stock)) {
    const split = await loadSplit(stock, range);
    return split.status === "ready" ? { days: split.days, sector: split.benchmarks.sector?.name } : { days: [] };
  }
  // A narrow fund is its sector, so whatever the market doesn't explain is the sector's
  const market = await fetchDailyCloses(MARKET_FUNDS[getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency)], range);
  return { days: market.length > 0 ? splitDays(closes, market).map((day) => ({ ...day, sector: day.own, own: 0, usual: Infinity })) : [], sector: companyName(stock.name) };
}

let latest = 0;

export async function refreshPortfolio() {
  const request = ++latest;
  const trades = store.trades.peek();
  if (trades.length === 0) {
    moves.value = { trades, result: { holdings: [], dates: [], values: [], yardstick: [], yardstickName: "" } };
    return;
  }
  const firstTrade = trades.reduce((first, trade) => (trade.created_at < first ? trade.created_at : first), trades[0].created_at);
  // A split needs a year of prices before the first day it explains
  const range = Date.now() - Date.parse(firstTrade) > 360 * 86_400_000 ? "10y" : "2y";
  const stocks = [...new Set(trades.map((trade) => trade.symbol))].map(stockOf);
  const currency = store.currency.peek();
  const yardstick = yardstickFor(currency, firstTrade.slice(0, 10));
  const [usdToCad, fund, histories] = await Promise.all([
    fetchDailyCloses("USDCAD=X", "10y"),
    fetchDailyCloses(formatYahooSymbol(yardstick.symbol), range),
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
      const { days, sector } = await splitOf(stock, closes, range);
      const rates = ratesBetween(getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency), currency, usdToCad);
      const latestPrice = closes[closes.length - 1].close * (rates ? rates[rates.length - 1].close : 1);
      const history = holdingHistory({
        trades: trades.filter((trade) => trade.symbol === stock.symbol),
        closes,
        days,
        rates,
        isBroadFund: isBroadFund(stock),
      });
      return { stock, history, closes, latestPrice, days, sector, isBroadFund: isBroadFund(stock) };
    }),
  );
  if (request !== latest) return;

  const gained = new Map<string, number>();
  for (const { history } of holdings) for (const day of history) gained.set(day.date, (gained.get(day.date) ?? 0) + totalOf(day));
  const dates = [...gained.keys()].sort();
  const start = store.startingCash.peek();
  let value = start;
  const values = dates.map((date) => (value += gained.get(date)!));
  const rates = ratesBetween(yardstick.currency, currency, usdToCad);
  const rateOn = rates && lookup(rates);
  const fundInAccount = rateOn ? fund.map(({ date, close }) => ({ date, close: close * rateOn(date) })) : fund;
  const sameMoney = fund.length > 0 ? sameMoneyIn(fundInAccount, trades, dates).map((gain) => start + gain) : [];
  moves.value = { trades, result: { holdings, dates, values, yardstick: sameMoney, yardstickName: yardstick.symbol } };
}

/** Recalculates after every trade and every round of quotes. */
export function keepPortfolioFresh(): () => void {
  return effect(() => {
    store.trades.value;
    store.lastQuotesAt.value;
    // Nothing can be valued without exchange rates, unless they're never coming
    if (!store.isAccountLoading.value && (store.rates.value.length > 0 || store.syncFailed.value)) void refreshPortfolio();
  });
}
