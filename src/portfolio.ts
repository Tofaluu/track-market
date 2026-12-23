// The portfolio's history, split day by day and holding by holding, for whichever screens show it.
import { computed, effect, signal } from "@preact/signals";
import { asHeld, splitDays, withDividends, type DailyClose, type DaySplit } from "./attribution";
import { benchmarksFor, isBroadFund, holdsDollars, isDollarFund, isFund } from "./benchmarks";
import { ratesBetween } from "./currency";
import type { ExposedHolding } from "./exposure";
import { companyName } from "./format";
import { dayOfTrade, type Payment, type Trade, signedShares, depositsFor, settle, inOrder, lowestCash } from "./ledger";
import { loadSplit } from "./loadSplit";
import { holdingHistory, holdingMove, lookup, sameMoneyIn, totalOf, type HoldingDay, type HoldingMove, type MoneyParts, cashMoves } from "./portfolioMove";
import { fetchDailyCloses, fetchDailyHistory, formatYahooSymbol, type DailyHistory } from "./services/yahooFinance";
import { store } from "./state";
import { getStockExpectedCurrency, isGone, type Currency, type Stock } from "./stocks";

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
  /** How far each stock ended up ahead of the same money in the yardstick, since the start */
  againstFund: { stock: Stock; gap: number }[];
  /** What the exchange rate did to the cash each day, when the account is shown in the currency it isn't kept in */
  cashMoves: number[];
  /** What was put in on each of those days, beyond the starting cash */
  deposits: number[];
  /** A share of the yardstick fund on each day, with its dividends put back in. Empty when its prices didn't arrive. */
  growth: number[];
  /** What the account would be worth had the yardstick been bought and sold in place of every stock */
  mirrored: number;
  /** Cash that no trade ever needed, on each day. It isn't part of the comparison: nobody chose to hold practice money. */
  idle: number[];
  yardstickName: string;
};

const moves = signal<{ trades: Trade[]; result: PortfolioMoves | "failed" } | null>(null);
/** null while loading. Never shows one account's numbers under another. */
export const portfolioMoves = computed(() => (moves.value?.trades === store.trades.value ? moves.value.result : null));

const MARKET_FUNDS = { USD: "SPY", CAD: "XIC.TO" };
type Range = "2y" | "10y";

/** A company that isn't listed any more, from the prices its owner traded at. Nobody can say what moved it in between. */
function goneHistory(trades: Trade[], until: string): DailyHistory {
  const byDay = new Map(inOrder(trades).map((trade) => [dayOfTrade(trade), trade.price]));
  const closes = [...byDay].map(([date, close]) => ({ date, close }));
  const last = closes[closes.length - 1];
  return { closes: last.date < until ? [...closes, { date: until, close: last.close }] : closes, dividends: [], splits: [], spinOffs: [] };
}

const historyOf = (stock: Stock, range: Range) => fetchDailyHistory(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), range);

async function splitOf(stock: Stock, closes: DailyClose[], range: Range, countsDividends: boolean): Promise<{ days: DaySplit[]; sector?: string }> {
  if (isBroadFund(stock) || isGone(stock.symbol)) return { days: [] };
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
    moves.value = { trades, result: { trades, range: "2y", holdings: [], dates: [], values: [], deposits: [], againstFund: [], cashMoves: [], growth: [], mirrored: 0, idle: [], yardstickName: "" } };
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
  const home = store.home.peek();
  const yardstick = yardstickFor(home, firstTrade.slice(0, 10));
  const [usdToCad, fund, listed] = await Promise.all([
    fetchDailyCloses("USDCAD=X", "10y"),
    fetchDailyHistory(formatYahooSymbol(yardstick.symbol), range),
    Promise.all(stocks.map((stock) => (isGone(stock.symbol) ? null : historyOf(stock, range)))),
  ]);
  if (request !== latest) return;

  const newest = usdToCad.length > 0 ? [...listed.flatMap((history) => history?.closes.slice(-1) ?? []), ...fund.closes.slice(-1)].map(({ date }) => date).sort().pop() : undefined;
  const histories = listed.map((history, i) => history ?? goneHistory(trades.filter((trade) => trade.symbol === stocks[i].symbol), newest ?? ""));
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
      const quoted = isGone(stock.symbol) ? currency : getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency);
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
        isCompany: !isFund(stock) && !isGone(stock.symbol),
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
  const toCurrency = ratesBetween(home, currency, usdToCad);
  const rateOn = toCurrency ? lookup(toCurrency) : () => 1;
  // The exchange rate keeps moving after the stock market closes, so the last day uses the latest one
  const rateAt = (date: string) => rateOn(date === dates[dates.length - 1] ? "9999-12-31" : date);
  const paid = holdings
      .flatMap(({ history }) => history.flatMap(({ date, dividends }) => (dividends > 0 ? [{ date, amount: dividends }] : [])))
      .sort((a, b) => a.date.localeCompare(b.date));
  const paidAtHome = paid.map(({ date, amount }) => ({ date, amount: amount / rateAt(date) }));
  store.dividends.value = { trades, paidAtHome };
  /** Payments added up by the trading day they count on */
  const byDay = (payments: Payment[]) => {
    const sums = dates.map(() => 0);
    for (const { date, amount } of payments) {
      const at = dates.findIndex((day) => day >= date);
      sums[at < 0 ? dates.length - 1 : at] += amount;
    }
    return sums;
  };
  const spent = (list: Trade[]) => list.map((trade) => ({ date: dayOfTrade(trade), amount: -signedShares(trade) * trade.price }));
  const homeTrades = store.homeTrades.peek();
  const deposits = byDay(store.deposits.peek());
  const [homeFlows, flows] = [byDay([...spent(homeTrades), ...paidAtHome, ...store.homeDeposits.peek()]), byDay([...spent(trades), ...paid, ...store.deposits.peek()])];
  const moved = toCurrency ? cashMoves(store.homeStart.peek(), store.startingCash.peek(), dates.map((_, i) => ({ home: homeFlows[i], shown: flows[i] })), dates.map(rateAt)) : dates.map(() => 0);
  let value = store.startingCash.peek();
  const values = dates.map((date, i) => (value += gained.get(date)! + deposits[i] + moved[i]));
  const fundRates = ratesBetween(yardstick.currency, home, usdToCad);
  const fundRateOn = fundRates ? lookup(fundRates) : () => 1;
  const fundAtHome = {
    closes: fund.closes.map(({ date, close }) => ({ date, close: close * fundRateOn(date) })),
    dividends: countsDividends ? fund.dividends.map(({ date, amount }) => ({ date, amount: amount * fundRateOn(date) })) : [],
  };
  const lastDate = dates[dates.length - 1];
  const hasFund = fund.closes.length > 0;
  const mirrored = hasFund ? sameMoneyIn(fundAtHome, homeTrades, [lastDate], store.homeStart.peek(), store.homeDeposits.peek(), paidAtHome)[0] * rateAt(lastDate) : 0;
  const idleAtHome = store.isFunded.peek() ? 0 : Math.max(0, lowestCash(homeTrades, store.homeStart.peek(), paidAtHome));
  const growthOn = lookup(withDividends(fund.closes, countsDividends ? fund.dividends : []));
  const growth = hasFund ? dates.map((date) => growthOn(date) * fundRateOn(date === lastDate ? "9999-12-31" : date) * rateAt(date)) : [];
  // Each stock's own money, put in the fund on the same days instead
  const againstFund = holdings.flatMap(({ stock, history }) => {
    if (fund.closes.length === 0 || isBroadFund(stock)) return [];
    const own = homeTrades.filter((trade) => trade.symbol === stock.symbol);
    const ownPaid = history.flatMap(({ date, dividends }) => (dividends > 0 ? [{ date, amount: dividends / rateAt(date) }] : []));
    const ownDeposits = depositsFor(own, ownPaid);
    const { cash } = settle(own, [...ownDeposits, ...ownPaid].reduce((sum, payment) => sum + payment.amount, 0));
    const [inFund] = sameMoneyIn(fundAtHome, own, [lastDate], 0, ownDeposits, ownPaid);
    return [{ stock, gap: history[history.length - 1].worth + (cash - inFund) * rateAt(lastDate) }];
  });
  moves.value = { trades, result: { trades, range, holdings, dates, values, deposits, againstFund, cashMoves: moved, growth, mirrored, idle: dates.map((date) => idleAtHome * rateAt(date)), yardstickName: yardstick.symbol } };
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
