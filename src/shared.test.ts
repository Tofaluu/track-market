import { expect, it } from "vitest";
import { explainShared, fromHash, thinned, toHash, type SharedMove } from "./shared";

const move: SharedMove = {
  from: "2026-06-24",
  to: "2026-12-22",
  parts: { market: -0.0065, sector: 0.0071, own: -0.0548, currency: 0, timing: 0, unknown: 0 },
  versus: -0.0211,
  chance: 0.34,
  yardstick: "VT",
  currency: "USD",
  isSample: false,
};

it("reads back what it wrote", () => {
  expect(fromHash(toHash(move))).toEqual(move);
  const bare = { ...move, versus: null, chance: null, isSample: true };
  expect(fromHash(toHash(bare))).toEqual(bare);
});

it("carries a small chart, and still reads links without one", () => {
  const line = { yours: [0, 0.031, -0.054], fund: [0, 0.012, -0.0329] };
  const read = fromHash(toHash({ ...move, line, isSample: true }))!;
  expect(read.isSample).toBe(true);
  read.line!.yours.forEach((gain, i) => expect(gain).toBeCloseTo(line.yours[i], 3));
  read.line!.fund.forEach((gain, i) => expect(gain).toBeCloseTo(line.fund[i], 3));
  expect(thinned(Array.from({ length: 500 }, (_, i) => i))).toMatchObject({ length: 48, 0: 0, 47: 499 });
  expect(fromHash(toHash({ ...move, line }).slice(0, -1))).toBeNull();
});

it("says what moved the portfolio without amounts", () => {
  expect(explainShared(move, "from Jun 24 to Dec 22").headline).toBe("Down 5.4% from Jun 24 to Dec 22, mostly the companies themselves.");
});

it("turns down links that aren't whole or can't be true", () => {
  const hash = toHash(move);
  for (const bad of [hash.replace("/VT", "/<b>"), hash.replace("/VT", ""), hash.replace("2026-12-22", "2026-99-99"), hash.replace("2026-12-22", "2025-12-22"), hash.replace("/340000/", "/3400000/"), "#/NVDA/2026-10-14/2026-11-19"])
    expect(fromHash(bad)).toBeNull();
});
