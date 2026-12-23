// What someone did with the money from each sale, and whether the swap was worth it.
import { dayOfTrade, inOrder, type Trade } from "./ledger";

/** Money spent longer after a sale than this was probably going to be spent anyway */
const DAYS = 30;

/** `into` is what the money bought, and `gained` is what that has made since, over what the sold shares would have. */
export type Switch = { into: string[]; spent: number; gained: number };

/** `gainOf` is what a share from a trade has made since it. Each dollar of a sale goes to the first purchase after it. */
export function switchesOf(trades: Trade[], gainOf: (trade: Trade) => number): Map<string, Switch> {
  const ordered = inOrder(trades);
  const left = new Map(ordered.map((trade) => [trade.id, trade.quantity * trade.price]));
  const found = new Map<string, Switch>();
  for (const sale of ordered) {
    if (sale.trade_type !== "SELL") continue;
    const proceeds = left.get(sale.id)!;
    let money = proceeds;
    let made = 0;
    const into = new Set<string>();
    for (const buy of ordered) {
      const days = (Date.parse(dayOfTrade(buy)) - Date.parse(dayOfTrade(sale))) / 86_400_000;
      if (buy.trade_type !== "BUY" || buy.symbol === sale.symbol || days < 0 || days > DAYS || buy.created_at < sale.created_at) continue;
      const used = Math.min(money, left.get(buy.id)!);
      if (used < 0.01) continue;
      left.set(buy.id, left.get(buy.id)! - used);
      money -= used;
      made += (used / buy.price) * gainOf(buy);
      into.add(buy.symbol);
    }
    const spent = proceeds - money;
    // Only the shares whose money was spent again were swapped for anything
    if (spent >= proceeds * 0.1) found.set(sale.id, { into: [...into], spent, gained: made - (spent / sale.price) * gainOf(sale) });
  }
  return found;
}
