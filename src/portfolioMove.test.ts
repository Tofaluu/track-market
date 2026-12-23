import { describe, expect, it } from "vitest";
import { asHeld, splitDays, withDividends, type DailyClose } from "./attribution";
import { adjustForSplits, depositsFor, settle, STARTING_CASH, tradeProblem, type Trade } from "./ledger";
import { addParts, holdingHistory, holdingMove, judge, lotsOf, sameMoneyIn, totalOf, cashMoves, yearlyReturn, heldIn, hurdleOf } from "./portfolioMove";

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

describe("sameMoneyIn", () => {
  const [day1, day2, day3, end] = [market[40], market[90], market[140], market[299]];
  const dates = market.slice(40).map((day) => day.date);

  it("follows the fund from the day the money went in", () => {
    const worth = sameMoneyIn({ closes: market, dividends: [] }, [trade(day1.date, "RY", "BUY", 10, 100)], dates, 1000);
    expect(worth[0]).toBeCloseTo(1000, 6);
    expect(last(worth.map((close) => ({ date: "", close })))).toBeCloseTo((1000 * end.close) / day1.close, 6);
  });

  it("matches an account that held the fund all along", () => {
    const own = [trade(day1.date, "SPY", "BUY", 5, day1.close), trade(day2.date, "SPY", "SELL", 2, day2.close), trade(day3.date, "SPY", "BUY", 1, day3.close)];
    const cash = 10_000 - 5 * day1.close + 2 * day2.close - day3.close;
    expect(sameMoneyIn({ closes: market, dividends: [] }, own, dates, 10_000).at(-1)).toBeCloseTo(cash + 4 * end.close, 6);
  });

  it("matches it with dividends paid as cash too", () => {
    const dividends = [{ date: day2.date, amount: 3 }];
    const own = [trade(day1.date, "SPY", "BUY", 5, day1.close)];
    const worth = sameMoneyIn({ closes: market, dividends }, own, dates, 5 * day1.close, [], [{ date: day2.date, amount: 15 }]);
    expect(worth.at(-1)).toBeCloseTo(5 * end.close + 15, 6);
  });

  it("never sells what it hasn't got, however well the stock did", () => {
    // Up 100-fold, all sold, and all of it put into something else the same day
    const winner = [trade(day1.date, "NVDA", "BUY", 10, 1), trade(day2.date, "KO", "BUY", 10, 100), trade(day2.date, "NVDA", "SELL", 10, 100)];
    const worth = sameMoneyIn({ closes: market, dividends: [] }, winner, dates, 0, [{ date: day1.date, amount: 10 }]);
    expect(Math.min(...worth)).toBeGreaterThan(5);
    expect(worth.at(-1)).toBeCloseTo((10 * end.close) / day1.close, 6);
  });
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

describe("holdingMove", () => {
  const input = (symbol: "NVDA" | "RY") => ({ trades: trades.filter((t) => t.symbol === symbol), closes: closes[symbol], days: splitDays(closes[symbol], market, symbol === "NVDA" ? chips : undefined), rates: symbol === "NVDA" ? fx : null });

  it("comes to the same total as the days, over any stretch", () => {
    const paid = [{ date: "2026-08-14", amount: 2.5 }];
    for (const symbol of ["NVDA", "RY"] as const)
      for (const [from, to] of [["", "2027-01-01"], ["2026-03-01", "2026-07-01"], ["2026-06-30", "2026-07-01"], ["2026-08-01", "2026-09-15"]]) {
        const holding = { ...input(symbol), days: splitDays(withDividends(closes[symbol], paid), market), dividends: paid };
        const days = holdingHistory(holding).filter((day) => day.date > from && day.date <= to);
        expect(totalOf(holdingMove(holding).between(from, to))).toBeCloseTo(totalOf(addParts(days)), 6);
      }
  });

  it("never says a company held back a stock that left its market far behind", () => {
    // Up 20-fold on its own, then half of it lost with the market flat: ahead by 10 times, however big the last fall was in dollars
    const flat = Array.from({ length: 700 }, (_, i) => ({ date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10), close: 100 * (1 + (i % 2) * 0.004) }));
    let close = 10;
    const winner = flat.map(({ date }, i) => ({ date, close: (close *= i < 150 ? 1 + ((i % 3) - 1) * 0.004 : i < 600 ? 20 ** (1 / 450) : 0.5 ** (1 / 100)) }));
    const bought = winner[150];
    const holding = { trades: [trade(bought.date, "KO", "BUY", 10, bought.close)], closes: winner, days: splitDays(winner, flat), rates: null };
    const parts = holdingMove(holding).between("", "2027-01-01");
    expect(totalOf(parts)).toBeCloseTo(10 * (winner[699].close - bought.close), 6);
    expect(parts.own).toBeGreaterThan(0.9 * totalOf(parts));
  });

  it("doesn't call days it can't split the company's own doing", () => {
    const early = [trade("2026-02-02", "NVDA", "BUY", 10, closes.NVDA.find((day) => day.date === "2026-02-02")!.close)];
    const days = splitDays(closes.NVDA, market, chips).filter((day) => day.date > "2026-06-01");
    const holding = { trades: early, closes: closes.NVDA, days, rates: null, dividends: [{ date: "2026-03-10", amount: 1 }] };
    const parts = holdingMove(holding).between("", "2026-05-29");
    expect(parts.unknown).not.toBe(0);
    expect(totalOf(parts)).toBeCloseTo(parts.unknown + parts.timing, 6);
    expect(totalOf(parts)).toBeCloseTo(totalOf(addParts(holdingHistory(holding).filter((day) => day.date <= "2026-05-29"))), 6);
  });

  it("sells the shares bought first, first", () => {
    const dates = ["a", "b", "c", "d"].map((_, i) => `2026-02-0${i + 2}`);
    const list = [trade(dates[0], "KO", "BUY", 10, 1), trade(dates[1], "KO", "BUY", 5, 1), trade(dates[2], "KO", "SELL", 12, 1)];
    expect(lotsOf(list, dates)).toEqual([{ shares: 10, from: 0, to: 2 }, { shares: 2, from: 1, to: 2 }, { shares: 3, from: 1, to: 3 }]);
  });
});

it("asHeld gives back the price before a spin-off, and hands its worth out", () => {
  const history = { closes: [{ date: "2026-01-05", close: 80 }, { date: "2026-01-06", close: 82 }], dividends: [], spinOffs: [{ date: "2026-01-06", ratio: 1.25 }] };
  expect(asHeld(history)).toEqual({ closes: [{ date: "2026-01-05", close: 100 }, { date: "2026-01-06", close: 82 }], dividends: [{ date: "2026-01-06", amount: 20 }] });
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

it("lets a sale pay for something bought the same past day", () => {
  const trades = [trade("2025-10-01", "AAPL", "BUY", 10, 100), trade("2026-03-02", "AAPL", "SELL", 10, 110)];
  expect(tradeProblem(trades, trade("2026-03-02", "MSFT", "BUY", 5, 200), 1000)).toBeNull();
  expect(tradeProblem(trades, trade("2026-02-27", "MSFT", "BUY", 5, 200), 1000)).toContain("your cash");
});

describe("cashMoves", () => {
  it("is only what the exchange rate did to the cash", () => {
    // 100 kept while it goes from 0.70 to 0.80, then 50 spent at 0.80
    const moves = cashMoves(100, 70, [{ home: 0, shown: 0 }, { home: 0, shown: 0 }, { home: -50, shown: -40 }], [0.7, 0.8, 0.8]);
    expect(moves.map((move) => Number(move.toFixed(9)))).toEqual([0, 10, 0]);
  });
});

describe("yearlyReturn", () => {
  it("counts each payment from the day it arrived", () => {
    expect(yearlyReturn([{ date: "2022-01-01", amount: 100 }], { date: "2024-01-01", amount: 121 })).toBeCloseTo(0.1, 3);
    // The second payment had only a year to grow
    expect(yearlyReturn([{ date: "2022-01-01", amount: 100 }, { date: "2023-01-01", amount: 100 }], { date: "2024-01-01", amount: 231 })).toBeCloseTo(0.1, 3);
  });
  it("says nothing before a year is up", () => {
    expect(yearlyReturn([{ date: "2024-01-01", amount: 100 }], { date: "2024-06-01", amount: 150 })).toBeNull();
  });
});

describe("heldIn", () => {
  it("leaves every deposit in the fund from its day", () => {
    expect(heldIn([10, 20, 40], 100, [0, 50, 0])).toEqual([100, 250, 500]);
    // From the second close, only what was there then
    expect(heldIn([10, 20, 40], 100, [0, 50, 0], 1)).toEqual([200]);
  });
});

it("sets the hurdle where the verdict changes", () => {
  // A company that swings 1% on its own each day
  const moves = Array.from({ length: 250 }, (_, i) => (i % 2 ? 0.01 : -0.01));
  const hurdle = hurdleOf(moves)!;
  expect(hurdle).toBeGreaterThan(0.4);
  const verdictAt = (year: number) => {
    // The same swings, leaning far enough to add up to `year`
    const lean = year / 250;
    const swing = Math.sqrt(0.01 ** 2 - lean ** 2);
    return judge(moves.map((move, i) => ({ date: String(1000 + i), own: Math.sign(move) * swing + lean, isSplit: true })))!.isClear;
  };
  expect([verdictAt(hurdle * 0.98), verdictAt(hurdle * 1.02)]).toEqual([false, true]);
});
