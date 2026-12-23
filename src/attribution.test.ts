import { describe, expect, it } from "vitest";
import { addUp, factorsOf, growthOf, splitDays, standoutDays, type DailyClose } from "./attribution";

// Repeatable noise, so a failure can be reproduced
function noise(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state / 2147483647 - 0.5) * 0.02;
  };
}
const dateOf = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const pricesFrom = (moves: number[]): DailyClose[] => {
  let close = 100;
  return [{ date: dateOf(0), close }, ...moves.map((move, i) => ({ date: dateOf(i + 1), close: (close *= 1 + move) }))];
};

const DAYS = 400;
const [m, s, c] = [noise(7), noise(99), noise(12345)];
const market = Array.from({ length: DAYS }, m);
const sectorOnly = Array.from({ length: DAYS }, s);
const company = Array.from({ length: DAYS }, () => c() * 0.3);
const sector = market.map((move, i) => 1.2 * move + sectorOnly[i]);
const stock = market.map((move, i) => 1.5 * move + 0.8 * sectorOnly[i] + company[i]);
company[390] = 0.09;
stock[390] = 1.5 * market[390] + 0.8 * sectorOnly[390] + 0.09;

const days = splitDays(pricesFrom(stock), pricesFrom(market), pricesFrom(sector));

describe("splitDays", () => {
  it("finds the parts a made-up stock was built from", () => {
    for (const i of [300, 340, 380]) {
      const day = days.find((d) => d.date === dateOf(i + 1))!;
      expect(day.market).toBeCloseTo(1.5 * market[i], 2);
      expect(day.sector).toBeCloseTo(0.8 * sectorOnly[i], 2);
      expect(day.own).toBeCloseTo(company[i], 2);
    }
  });

  it("always adds up to the real move", () => {
    for (const day of days) expect(day.market + day.sector + day.own).toBeCloseTo(day.total, 12);
  });

  it("judges a day only by the days before it", () => {
    const cut = 350;
    const early = splitDays(pricesFrom(stock.slice(0, cut)), pricesFrom(market.slice(0, cut)), pricesFrom(sector.slice(0, cut)));
    expect(early).toEqual(days.slice(0, early.length));
  });

  it("skips days one exchange was closed without losing any of the move", () => {
    const withHoliday = pricesFrom(market).filter((_, i) => i !== 380);
    const split = splitDays(pricesFrom(stock), withHoliday);
    expect(split.some((day) => day.date === dateOf(380))).toBe(false);
    const next = split.find((day) => day.date === dateOf(381))!;
    expect(next.total).toBeCloseTo((1 + stock[379]) * (1 + stock[380]) - 1, 10);
  });

  it("has nothing to say about a stock that only just listed", () => {
    expect(splitDays(pricesFrom(stock.slice(0, 60)), pricesFrom(market))).toEqual([]);
  });
});

describe("addUp", () => {
  it("matches the price change over the whole stretch, part by part", () => {
    const stretch = days.slice(-60);
    const sum = addUp(stretch);
    const prices = pricesFrom(stock);
    expect(sum.total).toBeCloseTo(prices[DAYS].close / prices[DAYS - 60].close - 1, 10);
    expect(sum.market + sum.sector + sum.own).toBeCloseTo(sum.total, 10);
    const fund = pricesFrom(market);
    expect(sum.marketMove).toBeCloseTo(fund[DAYS].close / fund[DAYS - 60].close - 1, 10);
  });

  it("is zero for no days", () => {
    expect(addUp([])).toMatchObject({ total: 0, market: 0, sector: 0, own: 0, usual: 0 });
  });
});

it("standoutDays picks the day the company did something, not the days the market did", () => {
  expect(standoutDays(days)[0].date).toBe(dateOf(391));
});

it("multiplies parts into the whole move, and leaves the company out where it says so", () => {
  const days = [
    { total: 0.1, market: 0.04, sector: 0.01, own: 0.05 },
    { total: -0.3, market: -0.02, sector: 0.03, own: -0.31 },
    { total: 0.5, market: 0.01, sector: 0.04, own: 0.45 },
  ];
  const { market, sector, own } = factorsOf(days);
  expect(market).toBeCloseTo(1.04 * 0.98 * 1.01, 12);
  expect(market * sector).toBeCloseTo(1.05 * 1.01 * 1.05, 12);
  expect(market * sector * own).toBeCloseTo(1.1 * 0.7 * 1.5, 12);
  expect(growthOf(days, "market", "sector").pop()).toBeCloseTo(market * sector, 12);
});
