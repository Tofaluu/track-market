import { explainPortfolio } from "./explainMove";
import { NO_PARTS } from "./portfolioMove";
import { expect, it } from "vitest";
import { explainMove } from "./explainMove";

const chips = { market: { symbol: "SPY", name: "The US market" }, sector: { symbol: "SMH", name: "Chip stocks" } };
const say = (market: number, sector: number, own: number, usual = 0.01) =>
  explainMove({ total: market + sector + own, market, sector, own, usual }, "NVIDIA", chips, "today");

it("names the biggest part of the move", () => {
  expect(say(-0.03, -0.004, 0.002).headline).toBe("Down 3.2% today, mostly the US market.");
  expect(say(0.002, 0.03, 0.001).headline).toBe("Up 3.3% today, mostly chip stocks doing better than the market.");
  expect(say(0.001, 0, 0.05).headline).toBe("Up 5.1% today, mostly NVIDIA itself.");
});

it("doesn't pick a cause when two parts are about the same", () => {
  expect(say(-0.011, -0.01, 0).headline).toBe("Down 2.1% today, with no single cause.");
});

it("never blames a part that pushed the other way", () => {
  expect(say(-0.05, 0.01, 0.06).headline).toBe("Up 2.0% today. NVIDIA itself lifted it, but the US market held it back.");
});

it("has no cause for a price that didn't move", () => {
  expect(say(0.01, -0.01, 0).headline).toBe("Flat today.");
});

it("points to the news only when the company's own part is far outside its normal range", () => {
  expect(say(0, 0, 0.015).detail).toContain("within its normal range");
  expect(say(0, 0, 0.025).detail).toContain("bigger than usual");
  expect(say(0, 0, -0.04).detail).toContain("look for company news");
});

it("names the two that pushed hardest when no one cause did most of it", () => {
  const parts = { ...NO_PARTS, market: -255, sector: -330, own: 100, currency: -130 };
  expect(explainPortfolio(parts, 100_000, "today", (amount) => `$${amount}`).headline).toBe("Down $615 (0.6%) today, mostly your sectors and the market.");
});

it("names the loudest day inside a quiet stretch", () => {
  const day = (date: string, own: number) => ({ total: own, market: 0, sector: 0, own, usual: 0.01, follows: 1, marketMove: 0, sectorMove: 0, date, from: date });
  const benchmarks = { market: { symbol: "SPY", name: "The US market" } };
  const { detail } = explainMove({ ...day("", 0.01), usual: 0.02 }, "Shopify", benchmarks, "over the past month", undefined, [day("2024-08-02", -0.04), day("2024-08-05", 0.06), day("2024-08-06", -0.01)]);
  expect(detail).toBe("Shopify’s own part is within its normal range overall. Its most unusual day was Aug\u00a05, 2024: +6.0% on its own.");
});

it("says what pulled the other way when it pulled hard", () => {
  // Intel over five years: the market more than doubled it, and the company lost half of that
  const parts = { market: 0.6, sector: 0.22, own: -0.72 };
  const split = { ...parts, total: 0.107, usual: 0.5, follows: 1, marketMove: 0.8, sectorMove: 0.2 };
  const benchmarks = { market: { symbol: "SPY", name: "The US market" }, sector: { symbol: "SMH", name: "Chip stocks" } };
  expect(explainMove(split, "Intel", benchmarks, "over the past 5 years").headline).toBe("Up 10.7% over the past 5 years. The US market lifted it, but Intel itself held it back.");
});

it("names both when two pushed about as hard against a third", () => {
  const parts = { ...NO_PARTS, market: 2091, own: 2051, sector: -3400 };
  expect(explainPortfolio(parts, 100_000, "today", (amount) => `$${amount}`).headline).toBe("Up $742 (0.7%) today. The market and your companies lifted it, but your sectors held it back.");
});

it("doesn't blame a market the stock hardly follows", () => {
  const rough = (market: number, own: number) => explainMove({ total: market + own, market, sector: 0, own, usual: 0.01 }, "GameStop", chips, "today", undefined, [], 0.01).headline;
  expect(rough(0.05, 0.001)).toBe("Up 5.1% today.");
  expect(rough(0.001, 0.05)).toBe("Up 5.1% today, mostly GameStop itself.");
});
