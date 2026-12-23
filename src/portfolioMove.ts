// Splits what a portfolio gained or lost, in dollars, into the market, sectors, the companies themselves, the
// exchange rate and the timing of trades. The parts always add up to the change in the account's value.
import { logWeight, rescale, type DailyClose, type DaySplit } from "./attribution";
import { dayOfTrade, inOrder, signedShares, type Payment, type Trade } from "./ledger";

export type MoneyParts = {
  market: number;
  sector: number;
  own: number;
  /** From the exchange rate, for stocks priced in the other currency */
  currency: number;
  /** From buying or selling at a different price than the day ended on */
  timing: number;
  /** From days before there were enough prices to split them */
  unknown: number;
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
  /** A fund that only holds US dollars */
  isDollar?: boolean;
};
type Kind = Pick<HoldingInput, "isBroadFund" | "isDollar">;

export const NO_PARTS: MoneyParts = { market: 0, sector: 0, own: 0, currency: 0, timing: 0, unknown: 0 };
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

/** Every trading day with what the price and the exchange rate were before and after it. */
function stepsOf({ closes, days, dividends = [], rates }: HoldingInput) {
  const priceOn = lookup(closes);
  const rateOn = rates ? lookup(rates) : () => 1;

  const paidBetween = (from: string, date: string) => dividends.reduce((sum, paid) => (paid.date > from && paid.date <= date ? sum + paid.amount : sum), 0);
  // Days too early to split still count, but nobody can say what moved them
  const plain = (from: string, date: string) => {
    const total = (priceOn(date) + paidBetween(from, date)) / priceOn(from) - 1;
    return { from, date, total, market: 0, sector: 0, own: 0, usual: Infinity, follows: 0, marketMove: 0, sectorMove: 0, isUnknown: true };
  };
  const first = days[0]?.from;
  const last = days[days.length - 1]?.date;
  const dates = closes.map((close) => close.date);
  const before = dates.filter((date) => first === undefined || date <= first);
  const after = last === undefined ? [] : dates.filter((date) => date >= last);
  const consecutive = (list: string[]) => list.slice(1).map((date, i) => plain(list[i], date));
  const lastDate = dates[dates.length - 1];
  // The exchange rate keeps moving after the stock market closes, so the last day uses the latest one
  const rateAt = (date: string) => (date === lastDate ? rateOn("9999-12-31") : rateOn(date));
  const steps = [...consecutive(before), ...days.map((day) => ({ ...day, isUnknown: false })), ...consecutive(after)].map((step) => {
    const paid = paidBetween(step.from, step.date);
    const [priceBefore, priceAfter] = [priceOn(step.from), priceOn(step.date)];
    return { ...step, paid, priceBefore, priceAfter, rateBefore: rateAt(step.from), rateAfter: rateAt(step.date), move: (priceAfter + paid) / priceBefore - 1 };
  });
  return { steps, firstDate: dates[0], lastDate, openingValue: priceOn(dates[0]) * rateAt(dates[0]) };
}
type Step = ReturnType<typeof stepsOf>["steps"][number];

/** A day's parts as fractions of the price before it, dividends included. */
const partsOf = (step: Step, { isBroadFund, isDollar }: Kind) => {
  const none = { market: 0, sector: 0, own: 0, currency: 0, unknown: 0 };
  if (isDollar) return { ...none, currency: step.move };
  if (isBroadFund) return { ...none, market: step.move };
  if (step.isUnknown) return { ...none, unknown: step.move };
  return { ...none, market: step.market, sector: step.sector, own: step.move - step.market - step.sector };
};

/** What a holding gained or lost each trading day since it was first bought, in the account's currency. */
export function holdingHistory(input: HoldingInput): HoldingDay[] {
  const { trades, closes, isBroadFund } = input;
  if (trades.length === 0 || closes.length === 0) return [];
  const { steps, firstDate, lastDate, openingValue } = stepsOf(input);
  const orders = trades.map((trade) => ({ day: dayOfTrade(trade), shares: signedShares(trade), price: trade.price })).sort((a, b) => a.day.localeCompare(b.day));

  const history: HoldingDay[] = [];
  let shares = 0;
  let next = 0;
  const settleUpTo = (date: string, value: number) => {
    let timing = 0;
    for (; next < orders.length && (orders[next].day <= date || date === lastDate); next++) {
      shares += orders[next].shares;
      timing += orders[next].shares * (value - orders[next].price);
    }
    return timing;
  };
  const openingTiming = settleUpTo(firstDate, openingValue);
  if (next > 0) history.push({ ...NO_PARTS, timing: openingTiming, dividends: 0, date: firstDate, worth: shares * openingValue, strays: 0, isSplit: false });

  for (const step of steps) {
    if (next === 0 && orders[0].day > step.date && step.date !== lastDate) continue;
    const held = shares;
    const { priceBefore, priceAfter, rateBefore, rateAfter, paid } = step;
    const base = held * priceBefore * rateBefore;
    const { market, sector, own, currency, unknown } = partsOf(step, input);
    const timing = settleUpTo(step.date, priceAfter * rateAfter);
    history.push({
      market: base * market,
      sector: base * sector,
      own: base * own,
      unknown: base * unknown,
      currency: base * currency + held * (priceAfter + paid) * (rateAfter - rateBefore),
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

type Lot = { shares: number; from: number; to: number };

/** Which shares were held from when to when, as places among `dates`. The first bought are the first sold. */
export function lotsOf(trades: Trade[], dates: string[]): Lot[] {
  const last = dates.length - 1;
  const at = (day: string) => {
    const found = dates.findIndex((date) => date >= day);
    return found < 0 ? last : found;
  };
  const open: Lot[] = [];
  const closed: Lot[] = [];
  const orders = trades.map((trade) => ({ at: at(dayOfTrade(trade)), shares: signedShares(trade) })).sort((a, b) => a.at - b.at || b.shares - a.shares);
  for (const order of orders) {
    if (order.shares > 0) open.push({ shares: order.shares, from: order.at, to: last });
    for (let left = -order.shares; left > 1e-9 && open.length > 0; ) {
      const sold = Math.min(left, open[0].shares);
      closed.push({ shares: sold, from: open[0].from, to: order.at });
      open[0].shares -= sold;
      left -= sold;
      if (open[0].shares <= 1e-9) open.shift();
    }
  }
  return [...closed, ...open].filter((lot) => lot.to > lot.from);
}

export type HoldingMove = {
  /** The parts of what was gained after `from` and up to `to`, which add up to the same as the days between them */
  between: (from: string, to: string) => MoneyParts;
  /** The company's own part of each day, for every dollar put in. Later gains don't make later days count for more. */
  bets: { date: string; own: number; isSplit: boolean }[];
};

/**
 * Splits what a holding did over any stretch. Adding up daily dollars would let one month on a big balance outweigh
 * years on a small one, so each batch of shares has its growth split instead, and only then turned into dollars.
 */
export function holdingMove(input: HoldingInput): HoldingMove {
  const { trades, closes, isBroadFund } = input;
  if (trades.length === 0 || closes.length === 0) return { between: () => ({ ...NO_PARTS }), bets: [] };
  const { steps, firstDate, openingValue } = stepsOf(input);
  const dates = [firstDate, ...steps.map((step) => step.date)];
  const values = [openingValue, ...steps.map((step) => step.priceAfter * step.rateAfter)];
  const lots = lotsOf(trades, dates);
  // Dividends leave the price, so they're kept out of its growth and added as the cash they are
  const receiver = input.isDollar ? "currency" : isBroadFund ? "market" : steps.some((step) => step.usual === Infinity && step.sector !== 0) ? "sector" : "own";

  const logs = [{ market: 0, sector: 0, own: 0, unknown: 0, currency: 0, paid: 0, paidUnknown: 0 }];
  for (const step of steps) {
    const before = logs[logs.length - 1];
    const parts = partsOf(step, input);
    const isUnknown = step.isUnknown && !isBroadFund && !input.isDollar;
    parts[isUnknown ? "unknown" : receiver] -= step.paid / step.priceBefore;
    const rate = step.rateAfter / step.rateBefore - 1;
    const price = step.priceAfter / step.priceBefore;
    const weight = logWeight(price * (1 + rate) - 1);
    logs.push({
      market: before.market + weight * parts.market,
      sector: before.sector + weight * parts.sector,
      own: before.own + weight * parts.own,
      unknown: before.unknown + weight * parts.unknown,
      currency: before.currency + weight * (parts.currency + rate * price),
      paid: before.paid + (isUnknown ? 0 : step.paid * step.rateAfter),
      paidUnknown: before.paidUnknown + (isUnknown ? step.paid * step.rateAfter : 0),
    });
  }

  const placeOf = lookup(dates.map((date, i) => ({ date, close: i })));
  const orders = trades.map((trade) => {
    const found = dates.findIndex((date) => date >= dayOfTrade(trade));
    const at = found < 0 ? dates.length - 1 : found;
    return { at, timing: signedShares(trade) * (values[at] - trade.price) };
  });
  const between = (from: string, to: string) => {
    const [first, last] = [from < dates[0] ? -1 : placeOf(from), to < dates[0] ? -1 : placeOf(to)];
    const sum = { ...NO_PARTS };
    for (const lot of lots) {
      const [start, end] = [Math.max(lot.from, first), Math.min(lot.to, last)];
      if (end <= start) continue;
      const worth = lot.shares * values[start];
      const scale = worth * rescale(values[end] / values[start] - 1);
      for (const part of ["market", "sector", "own", "unknown", "currency"] as const) sum[part] += scale * (logs[end][part] - logs[start][part]);
      sum[receiver] += lot.shares * (logs[end].paid - logs[start].paid);
      sum.unknown += lot.shares * (logs[end].paidUnknown - logs[start].paidUnknown);
    }
    for (const order of orders) if (order.at > first && order.at <= last) sum.timing += order.timing;
    return sum;
  };

  const stake = dates.map(() => 0);
  for (const lot of lots) {
    stake[lot.from] += lot.shares * values[lot.from];
    stake[lot.to] -= lot.shares * values[lot.from];
  }
  let staked = 0;
  const bets = steps.flatMap((step, i) => {
    staked += stake[i];
    return staked > 1e-6 ? [{ date: step.date, own: staked * partsOf(step, input).own, isSplit: !isBroadFund && Number.isFinite(step.usual) }] : [];
  });
  return { between, bets };
}

/**
 * What money left alone in a fund came to, on each day after `from` and up to `to`. `growth` has dividends put back in.
 * `start` was there from the beginning, or from the close of `from`, and each deposit joins on its day.
 */
export function heldIn(growth: number[], start: number, deposits: number[], from = -1, to = growth.length - 1): number[] {
  let units = start / growth[Math.max(0, from)];
  return growth.slice(from + 1, to + 1).map((worth, i) => (units += deposits[from + 1 + i] / worth) * worth);
}

/**
 * What the account would be worth on each date with one fund in place of everything it held. Every buy spends the same
 * share of its cash and every sale sells the same share of what that buy became, so it can never sell what it hasn't got.
 */
export function sameMoneyIn(fund: { closes: DailyClose[]; dividends: Payment[] }, trades: Trade[], dates: string[], startingCash = 0, deposits: Payment[] = [], paid: Payment[] = []): number[] {
  const priceOn = lookup(fund.closes);
  const orders = new Map<string, Trade[]>();
  for (const trade of inOrder(trades)) orders.set(dayOfTrade(trade), [...(orders.get(dayOfTrade(trade)) ?? []), trade]);
  const sumOn = (payments: Payment[], day: string) => payments.reduce((sum, { date, amount }) => (date === day ? sum + amount : sum), 0);
  const days = [...new Set([...orders.keys(), ...[...deposits, ...paid, ...fund.dividends].map(({ date }) => date)])].sort();

  const held = new Map<string, { shares: number; units: number }>();
  const unitsHeld = () => [...held.values()].reduce((sum, { units }) => sum + units, 0);
  let accountCash = startingCash;
  let cash = startingCash;
  const buy = (trade: Trade, price: number) => {
    const cost = trade.quantity * trade.price;
    const spent = cash * (accountCash > cost ? cost / accountCash : 1);
    const before = held.get(trade.symbol) ?? { shares: 0, units: 0 };
    held.set(trade.symbol, { shares: before.shares + trade.quantity, units: before.units + spent / price });
    accountCash = Math.max(0, accountCash - cost);
    cash -= spent;
  };
  const sell = (trade: Trade, price: number) => {
    const { shares, units } = held.get(trade.symbol) ?? { shares: 0, units: 0 };
    const sold = shares > 0 ? Math.min(1, trade.quantity / shares) : 0;
    held.set(trade.symbol, { shares: shares * (1 - sold), units: units * (1 - sold) });
    accountCash += trade.quantity * trade.price;
    cash += units * sold * price;
  };

  let next = 0;
  return dates.map((date, i) => {
    for (; next < days.length && (days[next] <= date || i === dates.length - 1); next++) {
      const day = days[next];
      const added = sumOn(deposits, day);
      // Paid out as cash, the same as the dividends of what it stands in for
      cash += added + unitsHeld() * sumOn(fund.dividends, day);
      accountCash += added + sumOn(paid, day);
      // A day's sales pay for its purchases, unless the shares sold were only bought that day
      const today = orders.get(day) ?? [];
      const isEarly = (trade: Trade) => trade.trade_type === "SELL" && (held.get(trade.symbol)?.shares ?? 0) >= trade.quantity * (1 - 1e-9);
      const early = new Set(today.filter(isEarly));
      for (const trade of [...early, ...today.filter((trade) => !early.has(trade))]) (trade.trade_type === "BUY" ? buy : sell)(trade, priceOn(day));
    }
    return cash + unitsHeld() * priceOn(date);
  });
}

/**
 * What the exchange rate did to the account's cash each day, when it's kept in another currency than it's shown in.
 * `flows` is what moved in and out of the cash that day, in both currencies, and `rates` is what one unit kept was worth.
 */
export function cashMoves(startHome: number, start: number, flows: { home: number; shown: number }[], rates: number[]): number[] {
  let home = startHome;
  let shown = start;
  return flows.map((flow, i) => {
    home += flow.home;
    const before = shown;
    shown = home * rates[i];
    return shown - before - flow.shown;
  });
}

/** What the money made a year, counting each payment in from the day it arrived. Null under a year, where it would only exaggerate. */
export function yearlyReturn(payments: Payment[], end: Payment): number | null {
  const years = (date: string) => (Date.parse(end.date) - Date.parse(date)) / (365.25 * 86_400_000);
  if (payments.length === 0 || end.amount <= 0 || years(payments[0].date) < 1) return null;
  const worthAt = (rate: number) => payments.reduce((sum, { date, amount }) => sum + amount * (1 + rate) ** years(date), 0);
  let [low, high] = [-0.999, 10];
  if (worthAt(high) < end.amount || worthAt(low) > end.amount) return null;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (worthAt(middle) < end.amount) low = middle;
    else high = middle;
  }
  return low;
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
  /** Whether they did better than nothing, counting every dollar put in the same */
  isAhead: boolean;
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
  return { isAhead: total > 0, chance: tailOf(Math.abs(total) / Math.sqrt(variance)), isClear, yearsToTell };
}

/** How far a company would have to beat its market and sector in a year before luck stopped being a fair answer, from its own daily moves. */
export function hurdleOf(moves: number[]): number | null {
  if (moves.length < 100) return null;
  const variance = (moves.reduce((sum, move) => sum + move ** 2, 0) / moves.length) * DAYS_A_YEAR;
  const prior = variance / 9;
  const spread = variance + prior;
  return Math.sqrt(2 * spread * (CLEAR + Math.log(spread / prior) / 2));
}
