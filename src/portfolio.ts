// The portfolio's history, split day by day and holding by holding, for whichever screens show it.
import { computed, effect, signal } from "@preact/signals";
import { asHeld, splitDays, withDividends, type DailyClose, type DaySplit } from "./attribution";
import { benchmarksFor, isBroadFund, holdsDollars, isDollarFund, isFund } from "./benchmarks";
import { ratesBetween } from "./currency";
import type { ExposedHolding } from "./exposure";
import { companyName } from "./format";
import { dayOfTrade, type Payment, type Trade } from "./ledger";
import { loadSplit } from "./loadSplit";
import { holdingHistory, holdingMove, lookup, sameMoneyIn, totalOf, type HoldingDay, type HoldingMove, type MoneyParts } from "./portfolioMove";
import { fetchDailyCloses, fetchDailyHistory, formatYahooSymbol, type DailyHistory } from "./services/yahooFinance";
import { store } from "./state";
import { getStockExpectedCurrency, type Currency, type Stock } from "./stocks";

const XEQT_SINCE = "2019-08-15";
/** What the same money would have done in one fund that holds the whole world's stocks. */
const yardstickFor = (currency: Currency, firstDay: string) =>
  currency === "CAD" && firstDay >= XEQT_SINCE ? ({ symbol: "XEQT", currency: "CAD" } as const) : ({ symbol: "VT", currency: "USD" } as const);

export type HoldingMoves = HoldingMove & {
  stock: Stock;
  history: HoldingDay[];
  closes: DailyClose[];
  /** What a share is worth now, in the account's currency */
  latestPrice: number;
  days: DaySplit[];
  /** Per share, in the account's currency */
  dividends: Payment[];
  /** The name of what its sector part follows */
  sector?: string;
  isBroadFund: boolean;
  isDollar: boolean;
  isCompany: boolean;
  /** What the shares of one trade did from then until now. For a sale, what they would have done. */
  sinceTrade: (trade: Trade) => MoneyParts;
  /** The fund that stands in for its sector */
  fund?: string;
  hasSpinOff: boolean;
  /** Its price in the account's currency, and the same with dividends put back in */
  closesInAccount: DailyClose[];
  grownInAccount: DailyClose[];
};
export type PortfolioMoves = {
  /** What it was all worked out from */
  trades: Trade[];
  range: Range;
  holdings: HoldingMoves[];
  /** Trading days since the first trade, oldest first */
  dates: string[];
  /** The account's value at the end of each of those days */
  values: number[];
  /** What was put in on each of those days, beyond the starting cash */
  deposits: number[];
  /** What it would have been with the same money in the yardstick fund */
  yardstick: number[];
  yardstickName: string;
};

const moves = signal<{ trades: Trade[]; result: PortfolioMoves | "failed" } | null>(null);
/** null while loading. Never shows one account's numbers under another. */
export const portfolioMoves = computed(() => (moves.value?.trades === store.trades.value ? moves.value.result : null));

const MARKET_FUNDS = { USD: "SPY", CAD: "XIC.TO" };
type Range = "2y" | "10y";

const historyOf = (stock: Stock, range: Range) => fetchDailyHistory(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), range);

async function splitOf(stock: Stock, closes: DailyClose[], range: Range, countsDividends: boolean): Promise<{ days: DaySplit[]; sector?: string }> {
  if (isBroadFund(stock)) return { days: [] };
  if (isDollarFund(stock.symbol)) {
    const days = closes.slice(1).map(({ date, close }, i) => {
      const move = close / closes[i].close - 1;
      return { from: closes[i].date, date, total: move, market: 0, sector: move, own: 0, usual: Infinity, follows: 0, marketMove: 0, sectorMove: move };
    });
    return { days, sector: "The US dollar" };
  }
  if (!isFund(stock)) {
    const split = await loadSplit(stock, range, countsDividends);
    if (split.status === "failed") throw new Error("Prices are missing");
    return split.status === "ready" ? { days: split.days, sector: split.benchmarks.sector?.name } : { days: [] };
  }
  // A narrow fund is its sector, so whatever the market doesn't explain is the sector's
  const fund = await fetchDailyHistory(MARKET_FUNDS[getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency)], range);
  if (fund.closes.length === 0) throw new Error("Prices are missing");
  const market = countsDividends ? withDividends(fund.closes, fund.dividends) : fund.closes;
  return { days: market.length > 0 ? splitDays(closes, market).map((day) => ({ ...day, sector: day.own, own: 0, usual: Infinity })) : [], sector: companyName(stock.name) };
}

/** A fund priced in Canadian dollars, seen in the US dollars its stocks trade in. The last day uses the latest rate, as everywhere else. */
function inDollars(history: DailyHistory, usdToCad: DailyClose[]): DailyHistory {
  const rateOn = lookup(usdToCad);
  const last = history.closes[history.closes.length - 1].date;
  const rateAt = (date: string) => rateOn(date === last ? "9999" : date);
  return {
    ...history,
    closes: history.closes.map(({ date, close }) => ({ date, close: close / rateAt(date) })),
    dividends: history.dividends.map(({ date, amount }) => ({ date, amount: amount / rateAt(date) })),
  };
}

/** A stock that isn't owned yet, ready to be put beside the ones that are. */
export async function exposedStock(stock: Stock): Promise<Omit<ExposedHolding, "worth">> {
  const { closes, dividends } = await historyOf(stock, "2y");
  const { days, sector } = await splitOf(stock, withDividends(closes, dividends), "2y", true);
  return { company: companyName(stock.name), sector, days, marketMoves: isBroadFund(stock) ? movesOf(closes) : undefined };
}
const movesOf = (closes: DailyClose[]) => new Map(closes.slice(1).map((point, i) => [point.date, point.close / closes[i].close - 1]));

/** What's owned now, as the exposure needs it. */
export const exposedHoldings = (holdings: HoldingMoves[]): (ExposedHolding & { symbol: string })[] =>
  holdings
    .map(({ stock, history, closes, days, sector, isBroadFund }) => ({
      symbol: stock.symbol,
      worth: history[history.length - 1].worth,
      company: companyName(stock.name),
      sector,
      days,
      marketMoves: isBroadFund ? movesOf(closes) : undefined,
    }))
    .filter(({ worth }) => worth > 0);

let latest = 0;

export async function refreshPortfolio() {
  const request = ++latest;
  const trades = store.trades.peek();
  if (trades.length === 0) {
    moves.value = { trades, result: { trades, range: "2y", holdings: [], dates: [], values: [], deposits: [], yardstick: [], yardstickName: "" } };
    return;
  }
  const firstTrade = trades.reduce((first, trade) => (trade.created_at < first ? trade.created_at : first), trades[0].created_at);
  // A split needs a year of prices before the first day it explains
  const range = Date.now() - Date.parse(firstTrade) > 360 * 86_400_000 ? "10y" : "2y";
  const stocks = await Promise.all([...new Set(trades.map((trade) => trade.symbol))].map((symbol) => store.stockOf(symbol)));
  if (request !== latest) return;
  const currency = store.currency.peek();
  // The database pays none, so the account in it is compared without them
  const countsDividends = !store.inAccount.peek();
  const yardstick = yardstickFor(currency, firstTrade.slice(0, 10));
  const [usdToCad, fund, histories] = await Promise.all([
    fetchDailyCloses("USDCAD=X", "10y"),
    fetchDailyHistory(formatYahooSymbol(yardstick.symbol), range),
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

  // One missing price would make every total wrong, so show nothing new instead
  const giveUp = () => {
    if (moves.peek()?.trades !== trades) moves.value = { trades, result: "failed" };
  };
  if (usdToCad.length === 0 || histories.some((history) => history.closes.length === 0)) {
    return giveUp();
  }
  const holdings = await Promise.all(
    stocks.map(async (stock, i) => {
      const quoted = getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency);
      const native = holdsDollars(stock) ? "USD" : quoted;
      const history = native === quoted ? histories[i] : inDollars(histories[i], usdToCad);
      // The database pays nothing out, so there a spin-off has to stay in the price
      const { closes, dividends: paid } = countsDividends ? asHeld(history) : { closes: history.closes, dividends: [] };
      const grown = withDividends(closes, paid);
      const { days, sector } = await splitOf(stock, grown, range, countsDividends);
      const rates = ratesBetween(native, currency, usdToCad);
      const latestPrice = closes[closes.length - 1].close * (rates ? rates[rates.length - 1].close : 1);
      const rateOn = rates && lookup(rates);
      const dividends = paid.map(({ date, amount }) => ({ date, amount: amount * (rateOn?.(date) ?? 1) }));
      const inAccount = (series: DailyClose[]) => (rateOn ? series.map(({ date, close }) => ({ date, close: close * rateOn(date) })) : series);
      const input = {
        trades: trades.filter((trade) => trade.symbol === stock.symbol),
        closes,
        days,
        dividends: paid,
        rates,
        isBroadFund: isBroadFund(stock),
        isDollar: isDollarFund(stock.symbol),
      };
      const firstBought = input.trades.map(dayOfTrade).sort()[0];
      const afterTrades = new Map<string, MoneyParts>();
      return {
        stock,
        history: holdingHistory(input),
        ...holdingMove(input),
        closes,
        latestPrice,
        days,
        dividends,
        sector,
        isBroadFund: input.isBroadFund,
        isDollar: input.isDollar,
        isCompany: !isFund(stock),
        sinceTrade: (trade: Trade) => {
          if (!afterTrades.has(trade.id)) afterTrades.set(trade.id, holdingMove({ ...input, trades: [{ ...trade, trade_type: "BUY" }] }).between("", "9999"));
          return afterTrades.get(trade.id)!;
        },
        fund: benchmarksFor(stock)?.sector?.symbol,
        hasSpinOff: countsDividends && histories[i].spinOffs.some((spinOff) => spinOff.date > firstBought),
        closesInAccount: inAccount(closes),
        grownInAccount: inAccount(grown),
      };
    }),
  ).catch(() => null);
  if (request !== latest) return;
  if (!holdings) return giveUp();

  const gained = new Map<string, number>();
  for (const { history } of holdings) for (const day of history) gained.set(day.date, (gained.get(day.date) ?? 0) + totalOf(day));
  const dates = [...gained.keys()].sort();
  store.dividends.value = {
    trades,
    paid: holdings
      .flatMap(({ history }) => history.flatMap(({ date, dividends }) => (dividends > 0 ? [{ date, amount: dividends }] : [])))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
  const deposits = dates.map(() => 0);
  for (const { date, amount } of store.deposits.peek()) {
    const at = dates.findIndex((day) => day >= date);
    deposits[at < 0 ? dates.length - 1 : at] += amount;
  }
  let value = store.startingCash.peek();
  const values = dates.map((date, i) => (value += gained.get(date)! + deposits[i]));
  const rates = ratesBetween(yardstick.currency, currency, usdToCad);
  const rateOn = rates && lookup(rates);
  const rateAt = (date: string) => rateOn?.(date) ?? 1;
  const fundInAccount = {
    closes: fund.closes.map(({ date, close }) => ({ date, close: close * rateAt(date) })),
    dividends: countsDividends ? fund.dividends.map(({ date, amount }) => ({ date, amount: amount * rateAt(date) })) : [],
  };
  const sameMoney = fund.closes.length > 0 ? sameMoneyIn(fundInAccount, trades, dates, store.startingCash.peek(), store.deposits.peek(), store.dividends.peek()?.paid ?? []) : [];
  moves.value = { trades, result: { trades, range, holdings, dates, values, deposits, yardstick: sameMoney, yardstickName: yardstick.symbol } };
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
