// Splits what a portfolio gained or lost, in dollars, into the market, sectors, the companies themselves, the
// exchange rate and the timing of trades. The parts always add up to the change in the account's value.
import type { DailyClose, DaySplit } from "./attribution";
import { dayOfTrade, signedShares, type Trade } from "./ledger";

export type MoneyParts = {
  market: number;
  sector: number;
  own: number;
  /** From the exchange rate, for stocks priced in the other currency */
  currency: number;
  /** From buying or selling at a different price than the day ended on */
  timing: number;
};

export type HoldingDay = MoneyParts & {
  date: string;
  /** Paid out that day. Already counted in the parts above. */
  dividends: number;
  /** What the shares were worth at the end of the day */
  worth: number;
  /** The company's own part as a multiple of its usual size that day */
  strays: number;
  /** false when the day can't be split, so the own part says nothing about the company */
  isSplit: boolean;
};

export type HoldingInput = {
  trades: Trade[];
  closes: DailyClose[];
  days: DaySplit[];
  /** Per share, in the stock's currency. `days` must be split with them counted too. */
  dividends?: { date: string; amount: number }[];
  /** From the stock's currency to the account's, or null when they're the same */
  rates: DailyClose[] | null;
  /** Broad funds move with the market by definition */
  isBroadFund?: boolean;
};

export const NO_PARTS: MoneyParts = { market: 0, sector: 0, own: 0, currency: 0, timing: 0 };
const PART_KEYS = Object.keys(NO_PARTS) as (keyof MoneyParts)[];

export function addParts(all: MoneyParts[]): MoneyParts {
  const sum = { ...NO_PARTS };
  for (const parts of all) for (const key of PART_KEYS) sum[key] += parts[key];
  return sum;
}
export const totalOf = (parts: MoneyParts) => PART_KEYS.reduce((sum, key) => sum + parts[key], 0);

/** Reads a series on any date, using the last value before it when that day has none. */
export function lookup(series: DailyClose[]): (date: string) => number {
  return (date) => {
    let low = 0;
    let high = series.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (series[middle].date <= date) low = middle;
      else high = middle - 1;
    }
    return series[low]?.close ?? NaN;
  };
}

/** What a holding gained or lost each trading day since it was first bought, in the account's currency. */
export function holdingHistory({ trades, closes, days, dividends = [], rates, isBroadFund }: HoldingInput): HoldingDay[] {
  if (trades.length === 0 || closes.length === 0) return [];
  const priceOn = lookup(closes);
  const rateOn = rates ? lookup(rates) : () => 1;
  const orders = trades.map((trade) => ({ day: dayOfTrade(trade), shares: signedShares(trade), price: trade.price })).sort((a, b) => a.day.localeCompare(b.day));

  const paidBetween = (from: string, date: string) => dividends.reduce((sum, paid) => (paid.date > from && paid.date <= date ? sum + paid.amount : sum), 0);
  // Days too early to split, or that one exchange was closed on, still count: as the stock's own move
  const plain = (from: string, date: string) => {
    const total = (priceOn(date) + paidBetween(from, date)) / priceOn(from) - 1;
    return { from, date, total, market: 0, sector: 0, own: total, usual: Infinity, follows: 0, marketMove: 0, sectorMove: 0 };
  };
  const first = days[0]?.from;
  const last = days[days.length - 1]?.date;
  const dates = closes.map((close) => close.date);
  const before = dates.filter((date) => first === undefined || date <= first);
  const after = last === undefined ? [] : dates.filter((date) => date >= last);
  const consecutive = (list: string[]) => list.slice(1).map((date, i) => plain(list[i], date));
  const steps = [...consecutive(before), ...days, ...consecutive(after)];

  const history: HoldingDay[] = [];
  let shares = 0;
  let next = 0;
  const lastDate = dates[dates.length - 1];
  const settleUpTo = (date: string, value: number) => {
    let timing = 0;
    for (; next < orders.length && (orders[next].day <= date || date === lastDate); next++) {
      shares += orders[next].shares;
      timing += orders[next].shares * (value - orders[next].price);
    }
    return timing;
  };
  // The exchange rate keeps moving after the stock market closes, so the last day uses the latest one
  const rateAt = (date: string) => (date === lastDate ? rateOn("9999-12-31") : rateOn(date));

  const openingValue = priceOn(dates[0]) * rateAt(dates[0]);
  const openingTiming = settleUpTo(dates[0], openingValue);
  if (next > 0) history.push({ ...NO_PARTS, timing: openingTiming, dividends: 0, date: dates[0], worth: shares * openingValue, strays: 0, isSplit: false });

  for (const step of steps) {
    if (next === 0 && orders[0].day > step.date && step.date !== lastDate) continue;
    const held = shares;
    const [priceBefore, priceAfter] = [priceOn(step.from), priceOn(step.date)];
    const [rateBefore, rateAfter] = [rateAt(step.from), rateAt(step.date)];
    const base = held * priceBefore * rateBefore;
    const paid = paidBetween(step.from, step.date);
    const move = (priceAfter + paid) / priceBefore - 1;
    const parts = isBroadFund
      ? { market: base * move, sector: 0, own: 0 }
      : { market: base * step.market, sector: base * step.sector, own: base * (move - step.market - step.sector) };
    const timing = settleUpTo(step.date, priceAfter * rateAfter);
    history.push({
      ...parts,
      currency: held * (priceAfter + paid) * (rateAfter - rateBefore),
      timing,
      dividends: held * paid * rateAfter,
      date: step.date,
      worth: shares * priceAfter * rateAfter,
      strays: held > 0 && !isBroadFund ? Math.abs(step.own) / step.usual : 0,
      isSplit: !isBroadFund && Number.isFinite(step.usual),
    });
  }
  return history;
}

/** What the same money would have gained by each date in one fund, bought and sold on the same days. */
export function sameMoneyIn(fund: DailyClose[], trades: Trade[], dates: string[]): number[] {
  const priceOn = lookup(fund);
  const orders = trades.map((trade) => ({ day: dayOfTrade(trade), money: signedShares(trade) * trade.price })).sort((a, b) => a.day.localeCompare(b.day));
  let units = 0;
  let paid = 0;
  let next = 0;
  return dates.map((date, i) => {
    for (; next < orders.length && (orders[next].day <= date || i === dates.length - 1); next++) {
      units += orders[next].money / priceOn(orders[next].day);
      paid += orders[next].money;
    }
    return units * priceOn(date) - paid;
  });
}

/** How far out on the normal curve `z` is, counting both sides (Zelen and Severo's approximation). */
function tailOf(z: number): number {
  const t = 1 / (1 + 0.2316419 * z);
  const tail = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return Math.min(1, 2 * tail * (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)));
}
const DAYS_A_YEAR = 250;
/** Someone with no skill at all should be told "hard to put down to luck" less than 1 time in 20, however often they look. */
const CLEAR = Math.log(20);

export type Verdict = {
  /** How often plain chance would move these companies' own parts at least this far, from 0 to 1 */
  chance: number;
  /** Too far for luck, even counting every day someone could have looked and stopped there */
  isClear: boolean;
  /** How many more years at this pace before it would be clear, or null when that's over MOST_YEARS */
  yearsToTell: number | null;
};
export const MOST_YEARS = 30;

/**
 * Whether the companies' own parts add up to more than luck, or null when there's too little to judge. Adding the
 * holdings up day by day first means companies that move together count as one bet.
 */
export function judge(days: Pick<HoldingDay, "date" | "own" | "isSplit">[]): Verdict | null {
  const byDate = new Map<string, number>();
  for (const day of days) if (day.isSplit) byDate.set(day.date, (byDate.get(day.date) ?? 0) + day.own);
  const moves = [...byDate.values()];
  const total = moves.reduce((sum, move) => sum + move, 0);
  const variance = moves.reduce((sum, move) => sum + move ** 2, 0);
  if (moves.length < 15 || variance === 0) return null;

  // A chance worked out for one fixed day comes up small sooner or later for anyone who keeps checking. This is
  // Robbins' mixture bound, which holds for all days at once. A ninth of a year's variance makes it sharpest at a year.
  const prior = ((variance / moves.length) * DAYS_A_YEAR) / 9;
  const isClearAfter = (times: number) => {
    const spread = variance * times + prior;
    return Math.log(prior / spread) / 2 + (total * times) ** 2 / (2 * spread) >= CLEAR;
  };
  const isClear = isClearAfter(1);
  let yearsToTell: number | null = isClear ? 0 : null;
  const soFar = moves.length / DAYS_A_YEAR;
  for (let more = 0.25; yearsToTell === null && more <= MOST_YEARS; more += 0.25) if (isClearAfter(1 + more / soFar)) yearsToTell = more;
  return { chance: tailOf(Math.abs(total) / Math.sqrt(variance)), isClear, yearsToTell };
}
