import { expect, it } from "vitest";
import type { DaySplit } from "./attribution";
import { exposureOf, likeness } from "./exposure";

const dates = Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
const wave = (every: number, size: number) => dates.map((_, i) => (Math.floor(i / every) % 2 ? size : -size));
const day = (i: number, market: number, sector: number, own: number, follows: number): DaySplit => ({
  date: dates[i], from: "", total: market + sector + own, market, sector, own, usual: 0.01, follows, marketMove: 0, sectorMove: 0,
});
// These never move together, so each one's share is its own size squared
const [market, chips, a, b] = [wave(1, 0.01), wave(2, 0.02), wave(4, 0.01), wave(8, 0.01)];
const stock = (company: string, own: number[]) => ({ worth: 50, company, sector: "Chip stocks", days: dates.map((_, i) => day(i, market[i], chips[i], own[i], 1.5)) });

it("sees through several companies to the one thing they all follow", () => {
  const { sources, follows } = exposureOf([stock("A", a), stock("B", b)])!;
  expect(sources[0]).toMatchObject({ name: "Chip stocks", kind: "sector" });
  // 0.0004 of 0.0004 + 0.0001 + two halves of 0.0001 squared
  expect(sources[0].share).toBeCloseTo(4 / 5.5, 3);
  expect(sources.reduce((sum, source) => sum + source.share, 0)).toBeCloseTo(1, 10);
  expect(follows).toBeCloseTo(1.5, 10);
});

it("counts a broad fund as the market, and needs enough shared days", () => {
  const fund = { worth: 100, company: "Everything", days: [], marketMoves: new Map(dates.map((date, i) => [date, market[i]])) };
  expect(exposureOf([fund])!.sources).toEqual([{ name: "The market", kind: "market", share: expect.closeTo(1, 10) }]);
  expect(exposureOf([{ ...fund, marketMoves: new Map([...fund.marketMoves].slice(0, 50)) }])).toBeNull();
});

it("a portfolio of nothing but index funds rides on the market alone", () => {
  const fund = (size: number) => ({ worth: 50, company: "Fund", days: [], marketMoves: new Map(dates.map((date, i) => [date, market[i] * size])) });
  expect(exposureOf([fund(1), fund(1.1)])!.sources).toHaveLength(1);
});

it("tells a stock that follows the others from one that doesn't", () => {
  const { worth: _, ...twin } = stock("C", a);
  expect(likeness(twin, [stock("A", a)])).toBeCloseTo(1, 6);
  const loner = { company: "D", days: dates.map((_, i) => day(i, 0, 0, b[i], 0)) };
  expect(Math.abs(likeness(loner, [stock("A", a)])!)).toBeLessThan(0.1);
});
