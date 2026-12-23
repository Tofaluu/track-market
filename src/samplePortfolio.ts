// What a first-time visitor sees: a made-up portfolio, bought at the real prices of about six months ago.
import { benchmarksFor } from "./benchmarks";
import { roundPrice, type Trade } from "./ledger";
import { fetchDailyCloses, formatYahooSymbol } from "./services/yahooFinance";
import { lookup } from "./portfolioMove";
import type { Currency } from "./stocks";
import { stockFromSymbol } from "./tickerDatabase";

/** Dollars put into each on the first day, in the account's own currency. */
const PURCHASES: Record<Currency, [symbol: string, dollars: number][]> = {
  CAD: [["XEQT", 28_000], ["NVDA", 18_000], ["RY", 14_000], ["AAPL", 13_000], ["SHOP", 11_000], ["INTC", 10_000]],
  USD: [["VT", 28_000], ["NVDA", 18_000], ["JPM", 14_000], ["AAPL", 13_000], ["NFLX", 11_000], ["INTC", 10_000]],
};
/** Halfway through, one stock is swapped for another */
const SWAP = { from: "INTC", to: "XOM" };
/** What it still owns */
export const sampleSymbols = (currency: Currency) => PURCHASES[currency].map(([symbol]) => (symbol === SWAP.from ? SWAP.to : symbol));

const REASONS: Record<string, string> = { NVDA: "Everyone building AI needs their chips.", XOM: "Oil demand will outlast the forecasts." };

const HELD_FOR_DAYS = 182;

export async function buildSampleTrades(currency: Currency, now = new Date()): Promise<Trade[] | null> {
  const purchases = PURCHASES[currency];
  const symbols = [...purchases.map(([symbol]) => symbol), SWAP.to];
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const [usdToCad, ...prices] = await Promise.all([
    fetchDailyCloses("USDCAD=X", "10y"),
    ...symbols.map((symbol) => fetchDailyCloses(formatYahooSymbol(symbol), "2y")),
    // Asked for now so the first explanation is ready sooner
    ...symbols.flatMap((symbol) => {
      const benchmarks = benchmarksFor(stockFromSymbol(symbol));
      return benchmarks ? [benchmarks.market, benchmarks.sector].flatMap((fund) => (fund ? [fetchDailyCloses(fund.symbol, "2y")] : [])) : [];
    }),
  ]);
  if (usdToCad.length === 0 || prices.slice(0, symbols.length).some((closes) => closes.length === 0)) return null;

  const tradeOn = (since: string, symbol: string, trade_type: Trade["trade_type"], quantityAt: (price: number) => number): Trade => {
    const closes = prices[symbols.indexOf(symbol)];
    const day = closes.find((close) => close.date >= since) ?? closes[closes.length - 1];
    const rate = lookup(usdToCad)(day.date);
    const isCad = stockFromSymbol(symbol).currency === "CAD";
    const price = roundPrice(isCad ? day.close : day.close * rate);
    const usd = isCad ? day.close / rate : day.close;
    return {
      id: `sample-${trade_type === "SELL" ? "sold-" : ""}${symbol}`,
      created_at: `${day.date}T20:00:00.000Z`,
      symbol,
      trade_type,
      quantity: quantityAt(currency === "CAD" ? price : usd),
      price,
      usd,
      reason: trade_type === "BUY" ? REASONS[symbol] : undefined,
    };
  };
  const bought = purchases.map(([symbol, dollars]) => tradeOn(daysAgo(HELD_FOR_DAYS), symbol, "BUY", (price) => Math.floor(dollars / price)));
  const swapped = bought.find((trade) => trade.symbol === SWAP.from)!;
  const sold = tradeOn(daysAgo(HELD_FOR_DAYS / 2), SWAP.from, "SELL", () => swapped.quantity);
  const proceeds = sold.quantity * (currency === "CAD" ? sold.price : sold.usd!);
  return [...bought, sold, tradeOn(daysAgo(HELD_FOR_DAYS / 2), SWAP.to, "BUY", (price) => Math.floor(proceeds / price))];
}
