// Which currency the account is counted in, and how to get there from the one a stock trades in.
import type { DailyClose } from "./attribution";
import type { Trade } from "./ledger";
import { dayOfTrade } from "./ledger";
import { lookup } from "./portfolioMove";
import type { Currency } from "./stocks";

const CANADIAN_ZONES = /^America\/(Toronto|Montreal|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Moncton|Whitehorse|Yellowknife|Iqaluit|Calgary)$|^Canada\//;

/** Canadians count in Canadian dollars; everyone else starts in US dollars. */
export const localCurrency = (): Currency => (CANADIAN_ZONES.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? "CAD" : "USD");

/** Daily exchange rates from one currency to the other, or null when they're the same. */
export function ratesBetween(from: Currency, to: Currency, usdToCad: DailyClose[]): DailyClose[] | null {
  if (from === to) return null;
  return from === "USD" ? usdToCad : usdToCad.map(({ date, close }) => ({ date, close: 1 / close }));
}

/** Trades are stored in CAD with their US price beside it. This gives them in the currency the account counts in. */
export function tradesIn(currency: Currency, trades: Trade[], usdToCad: DailyClose[]): Trade[] {
  if (currency === "CAD") return trades;
  const rateOn = lookup(usdToCad);
  return trades.map((trade) => ({ ...trade, price: trade.usd ?? trade.price / rateOn(dayOfTrade(trade)) }));
}
