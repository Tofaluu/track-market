// A portfolio's explanation small enough to live in a link: percentages only, no amounts and no stock names.
// trackmarket.dev/#/shared/<first day>/<last day>/<market>/<sector>/<own>/<currency>/<timing>/<too early to split>/<against the fund>/<chance>/<fund>/<CAD or USD>[/line/<lowest>/<highest>/<points>][/sample]
// The parts are in ten-thousandths of a percent, so they still add up once rounded, and an x stands for something that wasn't worked out.
import { formatPart, mainCause, mainPair, tugOfWar, type Said } from "./explainMove";
import { NO_PARTS, totalOf, type MoneyParts } from "./portfolioMove";
import type { Currency } from "./stocks";

export type SharedMove = {
  from: string;
  to: string;
  /** Each part as a share of what the portfolio was worth before */
  parts: MoneyParts;
  versus: number | null;
  chance: number | null;
  yardstick: string;
  currency: Currency;
  isSample: boolean;
  /** What each had gained by evenly spaced days, on the same scale as the parts */
  line?: { yours: number[]; fund: number[] };
};

const ORDER = ["market", "sector", "own", "currency", "timing", "unknown"] as const;
const SCALE = 1_000_000;
const packed = (value: number | null) => (value === null ? "x" : String(Math.round(value * SCALE) || 0));
const unpacked = (text: string) => (text === "x" ? null : Number(text) / SCALE);

const POINTS = 48;
/** Few enough points for a link */
export const thinned = (series: number[]) => (series.length <= POINTS ? series : Array.from({ length: POINTS }, (_, i) => series[Math.round((i / (POINTS - 1)) * (series.length - 1))]));

/** Each point as two letters, from 00 at the lowest to zz at the highest */
const STEPS = 36 ** 2 - 1;
function packedLine({ yours, fund }: { yours: number[]; fund: number[] }): string[] {
  const all = [...yours, ...fund];
  const [low, high] = [Math.floor(Math.min(...all) * 10_000), Math.ceil(Math.max(...all) * 10_000)];
  return ["line", String(low), String(high), all.map((gain) => Math.round(((gain * 10_000 - low) / (high - low || 1)) * STEPS).toString(36).padStart(2, "0")).join("")];
}
function unpackedLine(low: number, high: number, points: string) {
  const all = points.match(/../g)!.map((point) => (low + (parseInt(point, 36) / STEPS) * (high - low)) / 10_000);
  return { yours: all.slice(0, all.length / 2), fund: all.slice(all.length / 2) };
}

export function toHash(move: SharedMove): string {
  const numbers = [...ORDER.map((part) => move.parts[part]), move.versus, move.chance].map(packed);
  return ["#/shared", move.from, move.to, ...numbers, move.yardstick, move.currency, ...(move.line ? packedLine(move.line) : []), ...(move.isSample ? ["sample"] : [])].join("/");
}

/** Null for anything but a complete link, since anyone can type one. */
export function fromHash(hash: string): SharedMove | null {
  const match = /^#\/shared\/(\d{4}-\d\d-\d\d)\/(\d{4}-\d\d-\d\d)((?:\/-?\d{1,9}){6})\/(x|-?\d{1,9})\/(x|\d{1,7})\/(VT|XEQT)\/(CAD|USD)(?:\/line\/(-?\d{1,7})\/(-?\d{1,7})\/((?:[0-9a-z]{4}){2,48}))?(\/sample)?$/.exec(hash);
  if (!match || match[1] > match[2] || [match[1], match[2]].some((date) => Number.isNaN(Date.parse(date)))) return null;
  const parts = { ...NO_PARTS };
  match[3].slice(1).split("/").forEach((part, i) => (parts[ORDER[i]] = unpacked(part)!));
  const chance = unpacked(match[5]);
  if (chance !== null && chance > 1) return null;
  return { from: match[1], to: match[2], parts, versus: unpacked(match[4]), chance, yardstick: match[6], currency: match[7] as Currency, isSample: match[11] !== undefined, ...(match[10] && { line: unpackedLine(Number(match[8]), Number(match[9]), match[10]) }) };
}

export function explainShared({ parts, currency }: SharedMove, when: string): Said {
  const total = totalOf(parts);
  if (Math.abs(total) < 0.0005) return { headline: `Flat ${when}.` };
  const main = mainCause(
    [
      { size: parts.market, cause: "market" as const, text: "mostly the market" },
      { size: parts.sector, cause: "sector" as const, text: "mostly the sectors it’s in" },
      { size: parts.own, cause: "company" as const, text: "mostly the companies themselves" },
      { size: parts.currency, cause: undefined, text: `mostly the ${currency === "CAD" ? "US" : "Canadian"} dollar` },
      { size: parts.timing, cause: undefined, text: "mostly the timing of trades" },
      { size: parts.unknown, cause: undefined, text: "mostly from stocks that couldn’t be split" },
    ],
    Math.sign(total),
  );
  const named = [
    { size: parts.market, text: "the market" },
    { size: parts.sector, text: "its sectors" },
    { size: parts.own, text: "its companies" },
    { size: parts.currency, text: `the ${currency === "CAD" ? "US" : "Canadian"} dollar` },
  ];
  const pair = mainPair(named, Math.sign(total));
  const tug = tugOfWar([...named, { size: parts.timing, text: "the timing of trades" }, { size: parts.unknown, text: "stocks that couldn’t be split" }], Math.sign(total));
  if (tug) return { headline: `${total > 0 ? "Up" : "Down"} ${formatPart(Math.abs(total)).slice(1)} ${when}. ${tug}` };
  return { headline: `${total > 0 ? "Up" : "Down"} ${formatPart(Math.abs(total)).slice(1)} ${when}, ${main?.text ?? pair ?? "with no single cause"}.`, cause: main?.cause };
}
