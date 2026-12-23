// The paper-trading account: some starting cash and a list of trades. Everything else is worked out from the trades.
export const STARTING_CASH = 100_000;

export type Trade = {
  id: string;
  created_at: string;
  symbol: string;
  trade_type: "BUY" | "SELL";
  quantity: number;
  /** Per share, in CAD, rounded by `roundPrice` */
  price: number;
  /** The same in USD. Accounts in the database don't keep it. */
  usd?: number;
  /** Moved in from another broker rather than bought */
  isTransfer?: boolean;
  /** Why it was bought, in the buyer's words */
  reason?: string;
  /** Entered long after its date, by someone who could see how it turned out */
  isHindsight?: boolean;
};

/** A few days late is someone catching up. Any later, and the outcome was there to see. */
const LATE_DAYS = 7;
export const isHindsight = (date: string, now = Date.now()) => now - Date.parse(`${date}T20:00:00Z`) > LATE_DAYS * 86_400_000;

export type Position = { symbol: string; quantity: number; average_cost: number };

export const roundCents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** A share's price to the cent, or finer below a dollar, where a cent is a big part of it. */
export const roundPrice = (value: number) => (Math.abs(value) < 1 ? Math.round(value * 10_000) / 10_000 : roundCents(value));

const etDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
export const dayOfTrade = (trade: Trade) => etDate.format(new Date(trade.created_at));

/** Shares added (or, when sold, taken away). */
export const signedShares = (trade: Trade) => (trade.trade_type === "BUY" ? trade.quantity : -trade.quantity);

/** Oldest first. On the same moment buys come first, so a same-day round trip never looks like selling nothing. */
export const inOrder = (trades: Trade[]) =>
  [...trades].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.trade_type.localeCompare(b.trade_type));

// Fractional shares leave dust behind when they're all sold
const DUST = 1e-6;

/** Cash and positions after every trade. */
export function settle(trades: Trade[], startingCash = STARTING_CASH): { cash: number; positions: Position[] } {
  let cash = startingCash;
  const held = new Map<string, Position>();
  for (const trade of inOrder(trades)) {
    cash -= signedShares(trade) * trade.price;
    const before = held.get(trade.symbol) ?? { symbol: trade.symbol, quantity: 0, average_cost: 0 };
    const quantity = before.quantity + signedShares(trade);
    // Selling leaves the average cost of the shares that remain unchanged
    const averageCost =
      trade.trade_type === "BUY" ? (before.quantity * before.average_cost + trade.quantity * trade.price) / quantity : before.average_cost;
    if (quantity > DUST) held.set(trade.symbol, { symbol: trade.symbol, quantity, average_cost: averageCost });
    else held.delete(trade.symbol);
  }
  return { cash: roundCents(cash), positions: [...held.values()] };
}

/** Restates trades in today's shares: 10 shares bought at $1,200 before a 10-for-1 split become 100 at $120. */
export function adjustForSplits<T extends Trade>(trades: T[], splits: Record<string, { date: string; ratio: number }[]>): T[] {
  return trades.map((trade) => {
    const ratio = (splits[trade.symbol] ?? []).filter((split) => split.date > dayOfTrade(trade)).reduce((product, split) => product * split.ratio, 1);
    return ratio === 1 ? trade : { ...trade, quantity: trade.quantity * ratio, price: trade.price / ratio, usd: trade.usd && trade.usd / ratio };
  });
}

/** Money that arrives in the account on a day, in its currency. */
export type Payment = { date: string; amount: number };

/** What had to be put in, and when, for the cash to cover every trade: each day's shortfall, on that day. */
export function depositsFor(trades: Trade[], paid: Payment[]): Payment[] {
  const flows = new Map<string, number>();
  const add = (date: string, amount: number) => flows.set(date, (flows.get(date) ?? 0) + amount);
  for (const trade of trades) add(dayOfTrade(trade), -signedShares(trade) * trade.price);
  for (const { date, amount } of paid) add(date, amount);
  let cash = 0;
  return [...flows.keys()].sort().flatMap((date) => {
    cash += flows.get(date)!;
    if (cash > -0.005) return [];
    const amount = -cash;
    cash = 0;
    return [{ date, amount }];
  });
}

/** The lowest the cash gets, which a trade placed in the past can push below zero long before today. */
export function lowestCash(trades: Trade[], startingCash = STARTING_CASH, paid: Payment[] = []): number {
  let cash = startingCash;
  let next = 0;
  return inOrder(trades).reduce((lowest, trade, i, all) => {
    for (; next < paid.length && paid[next].date <= dayOfTrade(trade); next++) cash += paid[next].amount;
    cash -= signedShares(trade) * trade.price;
    // Trades on a past day share one moment, so what was sold can pay for what was bought
    return all[i + 1]?.created_at === trade.created_at ? lowest : Math.min(lowest, cash);
  }, startingCash);
}

/** Why a trade can't go through, or null when it can. */
export function tradeProblem(trades: Trade[], trade: Trade, startingCash = STARTING_CASH, paid: Payment[] = []): string | null {
  if (!(trade.quantity > 0)) return "Enter how many shares.";
  if (!(trade.price > 0)) return "There’s no price for this stock yet.";
  const isPast = trades.some((other) => other.created_at > trade.created_at);
  if (trade.trade_type === "BUY") {
    if (lowestCash([...trades, trade], startingCash, paid) >= -0.005) return null;
    return isPast ? "That’s more than your cash covered then, counting what you bought later." : "That’s more than your cash covers.";
  }
  let owned = 0;
  let lowest = Infinity;
  for (const other of inOrder([...trades, trade])) {
    if (other.symbol !== trade.symbol) continue;
    owned += signedShares(other);
    if (other.created_at >= trade.created_at) lowest = Math.min(lowest, owned);
  }
  if (lowest >= -DUST) return null;
  return isPast ? "You didn’t own that many shares then." : "You can’t sell more shares than you own.";
}
