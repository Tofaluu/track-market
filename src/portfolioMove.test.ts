import { describe, expect, it } from "vitest";
import { splitDays, type DailyClose } from "./attribution";
import { settle, STARTING_CASH_CAD, tradeProblem, type Trade } from "./ledger";
import { addParts, holdingHistory, sameMoneyIn, totalOf } from "./portfolioMove";

function wander(seed: number, start: number, size: number, days = 300): DailyClose[] {
  let state = seed;
  let close = start;
  return Array.from({ length: days }, (_, i) => {
    state = (state * 16807) % 2147483647;
    close *= 1 + (state / 2147483647 - 0.5) * size;
    return { date: new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10), close };
  });
}
const trade = (day: string, symbol: string, type: Trade["trade_type"], quantity: number, price: number): Trade => ({
  id: `${day}${symbol}${type}`, created_at: `${day}T16:00:00Z`, symbol, trade_type: type, quantity, price,
});

const market = wander(3, 500, 0.02);
const chips = wander(11, 200, 0.04);
const fx = wander(29, 1.4, 0.008);
const closes = { NVDA: wander(5, 120, 0.05), RY: wander(17, 170, 0.02) };
const last = (series: DailyClose[]) => series[series.length - 1].close;
const trades = [
  trade("2026-02-02", "NVDA", "BUY", 100, 171.23),
  trade("2026-07-01", "NVDA", "SELL", 40, 160.1),
  trade("2026-07-01", "RY", "BUY", 50, 168.4),
  trade("2026-09-10", "NVDA", "BUY", 25, 181.77),
  trade("2026-09-20", "RY", "SELL", 50, 175.02),
];
const historyOf = (symbol: "NVDA" | "RY") =>
  holdingHistory(
    {
      trades: trades.filter((t) => t.symbol === symbol),
      closes: closes[symbol],
      days: splitDays(closes[symbol], market, symbol === "NVDA" ? chips : undefined),
      isUsd: symbol === "NVDA",
    },
    fx,
  );

describe("holdingHistory", () => {
  it("adds up, to the cent, to what the account gained", () => {
    const { cash, positions } = settle(trades);
    expect(positions).toHaveLength(1);
    const account = cash + positions[0].quantity * last(closes.NVDA) * last(fx);
    const parts = addParts([...historyOf("NVDA"), ...historyOf("RY")]);
    expect(totalOf(parts)).toBeCloseTo(account - STARTING_CASH_CAD, 2);
  });

  it("puts nothing in currency for a Canadian stock", () => {
    expect(addParts(historyOf("RY")).currency).toBe(0);
    expect(addParts(historyOf("NVDA")).currency).not.toBe(0);
  });

  it("counts a trade made after the latest price, at the price it was made at", () => {
    const late = [trade("2027-01-15", "RY", "BUY", 10, last(closes.RY))];
    const history = holdingHistory({ trades: late, closes: closes.RY, days: [], isUsd: false }, fx);
    expect(history[history.length - 1].worth).toBeCloseTo(10 * last(closes.RY), 6);
    expect(totalOf(addParts(history))).toBeCloseTo(0, 6);
  });

  it("starts on the day of the first trade", () => {
    expect(historyOf("NVDA")[0].date).toBe("2026-02-02");
  });
});

it("sameMoneyIn follows the fund from the day the money went in", () => {
  const buy = [trade("2026-03-02", "RY", "BUY", 10, 100)];
  const bought = market.find((day) => day.date === "2026-03-02")!.close;
  const [start, end] = sameMoneyIn(market, buy, ["2026-03-02", market[299].date]);
  expect(start).toBeCloseTo(0, 6);
  expect(end).toBeCloseTo(1000 * (last(market) / bought - 1), 6);
});

describe("ledger", () => {
  it("averages the cost of buys and keeps it through a sale", () => {
    const { cash, positions } = settle([
      trade("2026-02-02", "KO", "BUY", 10, 100),
      trade("2026-02-03", "KO", "BUY", 30, 120),
      trade("2026-02-04", "KO", "SELL", 20, 130),
    ]);
    expect(positions).toEqual([{ symbol: "KO", quantity: 20, average_cost: 115 }]);
    expect(cash).toBe(100_000 - 1000 - 3600 + 2600);
  });

  it("refuses what the account can't cover", () => {
    const ask = (trade_type: Trade["trade_type"], quantity: number, price = 1000) => tradeProblem([], { symbol: "KO", trade_type, quantity, price });
    expect(ask("BUY", 100)).toBeNull();
    expect(ask("BUY", 101)).toContain("cash");
    expect(ask("SELL", 1)).toContain("more shares");
    expect(ask("BUY", 1.5)).toContain("whole number");
    expect(ask("BUY", 1, 0)).toContain("no price");
  });
});
