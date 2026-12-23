import { expect, it } from "vitest";
import { draw, everyWay, gainOf } from "./randomPickers";

const dates = ["2026-02-02", "2026-02-03", "2026-02-04"];
const series = (...closes: number[]) => closes.map((close, i) => ({ date: dates[i], close }));
const buy = { id: "a", created_at: "2026-02-02T20:00:00Z", symbol: "KO", trade_type: "BUY" as const, quantity: 10, price: 50 };

it("puts the same money in the other company for the same days", () => {
  expect(gainOf([buy], dates, () => 50, series(20, 21, 30))).toBeCloseTo(250, 9);
  const sold = { ...buy, id: "b", created_at: "2026-02-03T20:00:00Z", trade_type: "SELL" as const };
  expect(gainOf([buy, sold], dates, () => 50, series(20, 21, 30))).toBeCloseTo(25, 9);
});

it("leaves out a company that wasn't trading yet", () => {
  expect(gainOf([buy], dates, () => 50, series(20, 21, 30).slice(1))).toBeNull();
});

it("never gives one person the same company twice, and always draws the same crowd", () => {
  const options = [{ symbol: "A", gain: 1 }, { symbol: "B", gain: 10 }];
  const crowd = draw([options, options], 50);
  expect(new Set(crowd)).toEqual(new Set([11]));
  expect(draw([options], 200)).toEqual(draw([options], 200));
});

it("goes through every way to pick when there are few", () => {
  const options = [{ symbol: "A", gain: 1 }, { symbol: "B", gain: 10 }, { symbol: "C", gain: 100 }];
  expect(everyWay([options, options])).toEqual([11, 11, 101, 101, 110, 110]);
  expect(everyWay(Array.from({ length: 9 }, (_, i) => options.map(({ symbol, gain }) => ({ symbol: symbol + i, gain }))))).toBeNull();
});
