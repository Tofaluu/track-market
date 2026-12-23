import { describe, expect, it } from "vitest";
import { splitDays, withDividends, type DailyClose } from "./attribution";
import { adjustForSplits, depositsFor, settle, STARTING_CASH, tradeProblem, type Trade } from "./ledger";
import { addParts, holdingHistory, judge, sameMoneyIn, totalOf } from "./portfolioMove";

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
      rates: symbol === "NVDA" ? fx : null,
    },
  );

describe("holdingHistory", () => {
  it("adds up, to the cent, to what the account gained", () => {
    const { cash, positions } = settle(trades);
    expect(positions).toHaveLength(1);
    const account = cash + positions[0].quantity * last(closes.NVDA) * last(fx);
    const parts = addParts([...historyOf("NVDA"), ...historyOf("RY")]);
    expect(totalOf(parts)).toBeCloseTo(account - STARTING_CASH, 2);
  });

  it("puts nothing in currency for a Canadian stock", () => {
    expect(addParts(historyOf("RY")).currency).toBe(0);
    expect(addParts(historyOf("NVDA")).currency).not.toBe(0);
  });

  it("counts a trade made after the latest price, at the price it was made at", () => {
    const late = [trade("2027-01-15", "RY", "BUY", 10, last(closes.RY))];
    const history = holdingHistory({ trades: late, closes: closes.RY, days: [], rates: null });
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
    const ask = (trade_type: Trade["trade_type"], quantity: number, price = 1000) => tradeProblem([], trade("2026-12-01", "KO", trade_type, quantity, price));
    expect(ask("BUY", 100)).toBeNull();
    expect(ask("BUY", 101)).toContain("cash");
    expect(ask("SELL", 1)).toContain("more shares");
    expect(ask("BUY", 0)).toContain("how many");
    expect(ask("BUY", 1, 0)).toContain("no price");
  });

  it("checks a trade placed in the past against everything that came after it", () => {
    const later = [trade("2026-06-01", "KO", "BUY", 90, 1000), trade("2026-07-01", "KO", "SELL", 90, 1000)];
    expect(tradeProblem(later, trade("2026-03-01", "RY", "BUY", 11, 1000))).toContain("bought later");
    expect(tradeProblem(later, trade("2026-08-01", "RY", "BUY", 100, 1000))).toBeNull();
    expect(tradeProblem(later, trade("2026-06-15", "KO", "SELL", 1, 1000))).toContain("then");
  });

  it("turns shares bought before a split into today's shares", () => {
    const [before, after] = adjustForSplits([trade("2024-06-03", "NVDA", "BUY", 40, 1500), trade("2024-06-10", "NVDA", "BUY", 5, 160)], {
      NVDA: [{ date: "2024-06-10", ratio: 10 }],
    });
    expect(before).toMatchObject({ quantity: 400, price: 150 });
    expect(after).toMatchObject({ quantity: 5, price: 160 });
  });
});

describe("dividends", () => {
  const paid = [{ date: "2026-03-10", amount: 2 }, { date: "2026-08-14", amount: 2.5 }];

  it("are earned by the shares held the day before, on top of the price", () => {
    const history = holdingHistory({ trades: [trade("2026-02-02", "RY", "BUY", 10, 168)], closes: closes.RY, days: splitDays(withDividends(closes.RY, paid), market), dividends: paid, rates: null });
    expect(history.reduce((sum, day) => sum + day.dividends, 0)).toBeCloseTo(45, 6);
    expect(totalOf(addParts(history))).toBeCloseTo(10 * (last(closes.RY) - 168) + 45, 6);
    const late = holdingHistory({ trades: [trade("2026-08-14", "RY", "BUY", 10, 168)], closes: closes.RY, days: [], dividends: paid, rates: null });
    expect(late.reduce((sum, day) => sum + day.dividends, 0)).toBe(0);
  });

  it("leave a series alone until the first one", () => {
    const grown = withDividends(closes.RY, paid);
    const at = closes.RY.findIndex((day) => day.date === "2026-03-10");
    expect(grown[at - 1].close).toBeCloseTo(closes.RY[at - 1].close, 6);
    expect(grown[at].close).toBeCloseTo(closes.RY[at].close + 2, 6);
  });
});

it("depositsFor puts money in only on the days it was short", () => {
  const list = [trade("2026-02-02", "KO", "BUY", 10, 100), trade("2026-03-02", "KO", "SELL", 5, 120), trade("2026-03-02", "RY", "BUY", 6, 100), trade("2026-04-02", "RY", "BUY", 1, 100)];
  expect(depositsFor(list, [])).toEqual([{ date: "2026-02-02", amount: 1000 }, { date: "2026-04-02", amount: 100 }]);
  expect(depositsFor(list, [{ date: "2026-03-20", amount: 30 }])).toEqual([{ date: "2026-02-02", amount: 1000 }, { date: "2026-04-02", amount: 70 }]);
});

describe("judge", () => {
  const day = (own: number, i: number, isSplit = true) => ({ own, isSplit, date: String(i) });
  const days = (moves: number[], count = 20) => Array.from({ length: count }, (_, i) => day(moves[i % moves.length], i));

  it("matches the normal curve", () => {
    // Twelve up days against eight down is 4 / √20 = 0.89 spreads, which chance beats 37% of the time
    expect(judge(days([1, 1, 1, -1, -1]))!.chance).toBeCloseTo(0.371, 2);
    expect(judge(days([1, -1]))!.chance).toBeCloseTo(1, 6);
  });

  it("counts companies that move together as one bet", () => {
    const one = days([1, 1, 1, -1, -1]);
    expect(judge([...one, ...one, ...one])!.chance).toBeCloseTo(judge(one)!.chance, 10);
  });

  it("doesn't judge a few days, or days that can't be split", () => {
    expect(judge(days([1], 10))).toBeNull();
    expect(judge(Array.from({ length: 30 }, (_, i) => day(50, i, false)))).toBeNull();
  });

  it("asks for more than one good look, and says how long that would take", () => {
    const promising = judge(days([1, 1, 1, -1, -1], 100))!;
    expect(promising.chance).toBeLessThan(0.05);
    expect(promising.isClear).toBe(false);
    const more = Math.ceil(promising.yearsToTell! * 250) + 5;
    expect(judge(days([1, 1, 1, -1, -1], 100 + more))!.isClear).toBe(true);
    expect(judge(days([1, -1]))!.yearsToTell).toBeNull();
  });
});
