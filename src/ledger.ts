// The paper-trading account: $100,000 CAD and a list of trades. Everything else is worked out from the trades.
export const STARTING_CASH_CAD = 100_000;

export type Trade = {
  id: string;
  created_at: string;
  symbol: string;
  trade_type: "BUY" | "SELL";
  quantity: number;
  /** Per share, in CAD, rounded to the cent */
  price: number;
};

/** `average_cost` is per share in CAD. */
export type Position = { symbol: string; quantity: number; average_cost: number };

export const roundCents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** Shares added (or, when sold, taken away). */
export const signedShares = (trade: Trade) => (trade.trade_type === "BUY" ? trade.quantity : -trade.quantity);

const inOrder = (trades: Trade[]) => [...trades].sort((a, b) => a.created_at.localeCompare(b.created_at));

/** Cash and positions after every trade. */
export function settle(trades: Trade[]): { cash: number; positions: Position[] } {
  let cash = STARTING_CASH_CAD;
  const held = new Map<string, Position>();
  for (const trade of inOrder(trades)) {
    cash -= signedShares(trade) * trade.price;
    const before = held.get(trade.symbol) ?? { symbol: trade.symbol, quantity: 0, average_cost: 0 };
    const quantity = before.quantity + signedShares(trade);
    // Selling leaves the average cost of the shares that remain unchanged
    const averageCost =
      trade.trade_type === "BUY" ? (before.quantity * before.average_cost + trade.quantity * trade.price) / quantity : before.average_cost;
    if (quantity > 0) held.set(trade.symbol, { symbol: trade.symbol, quantity, average_cost: averageCost });
    else held.delete(trade.symbol);
  }
  return { cash: roundCents(cash), positions: [...held.values()] };
}

/** Why a trade can't go through, or null when it can. */
export function tradeProblem(trades: Trade[], trade: Pick<Trade, "symbol" | "trade_type" | "quantity" | "price">): string | null {
  if (!Number.isInteger(trade.quantity) || trade.quantity <= 0) return "Enter a whole number of shares.";
  if (!(trade.price > 0)) return "There’s no price for this stock yet.";
  const { cash, positions } = settle(trades);
  if (trade.trade_type === "BUY") {
    return roundCents(trade.quantity * trade.price) > cash ? "That’s more than your cash covers." : null;
  }
  const owned = positions.find((position) => position.symbol === trade.symbol)?.quantity ?? 0;
  return trade.quantity > owned ? "You can’t sell more shares than you own." : null;
}
