// A portfolio's explanation small enough to live in a link: percentages only, no amounts and no stock names.
// trackmarket.dev/#/shared/<first day>/<last day>/<market>/<sector>/<own>/<currency>/<timing>/<too early to split>/<against the fund>/<chance>/<fund>/<CAD or USD>[/sample]
// The parts are in hundredths of a percent, and an x stands for something that wasn't worked out.
import { formatPart, mainCause, type Said } from "./explainMove";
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
};

const ORDER = ["market", "sector", "own", "currency", "timing", "unknown"] as const;
const packed = (value: number | null) => (value === null ? "x" : String(Math.round(value * 10_000) || 0));
const unpacked = (text: string) => (text === "x" ? null : Number(text) / 10_000);

export function toHash(move: SharedMove): string {
  const numbers = [...ORDER.map((part) => move.parts[part]), move.versus, move.chance].map(packed);
  return ["#/shared", move.from, move.to, ...numbers, move.yardstick, move.currency, ...(move.isSample ? ["sample"] : [])].join("/");
}

/** Null for anything but a complete link, since anyone can type one. */
export function fromHash(hash: string): SharedMove | null {
  const match = /^#\/shared\/(\d{4}-\d\d-\d\d)\/(\d{4}-\d\d-\d\d)((?:\/-?\d{1,7}){6})\/(x|-?\d{1,7})\/(x|\d{1,5})\/(VT|XEQT)\/(CAD|USD)(\/sample)?$/.exec(hash);
  if (!match || match[1] > match[2] || [match[1], match[2]].some((date) => Number.isNaN(Date.parse(date)))) return null;
  const parts = { ...NO_PARTS };
  match[3].slice(1).split("/").forEach((part, i) => (parts[ORDER[i]] = unpacked(part)!));
  const chance = unpacked(match[5]);
  if (chance !== null && chance > 1) return null;
  return { from: match[1], to: match[2], parts, versus: unpacked(match[4]), chance, yardstick: match[6], currency: match[7] as Currency, isSample: match[8] !== undefined };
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
      { size: parts.unknown, cause: undefined, text: "mostly from before it could be split" },
    ],
    Math.sign(total),
  );
  return { headline: `${total > 0 ? "Up" : "Down"} ${formatPart(Math.abs(total)).slice(1)} ${when}, ${main?.text ?? "with no single cause"}.`, cause: main?.cause };
}
