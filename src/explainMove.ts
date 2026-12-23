// Puts a split move into a sentence or two.
import type { DaySplit, Split, Stretch } from "./attribution";
import type { Benchmarks } from "./benchmarks";
import { possessive } from "./format";
import { totalOf, type MoneyParts } from "./portfolioMove";

type Explained = Split & { usual: number };

/** What a move is split into, each with its own colour on every screen. */
export type Cause = "market" | "sector" | "company";
/** `cause` is the one the sentence ends on, when there is one. */
export type Said = { headline: string; cause?: Cause };

export const formatPart = (part: number) => `${part >= 0 ? "+" : "−"}${Math.abs(part * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** Names are written to start a row; mid-sentence only proper nouns keep their capital. */
export const midSentence = (name: string) => (/^The |^(?!Canadian|Chinese|Brazilian|Indian|Japanese|European).* (stocks|miners)$/.test(name) ? name[0].toLowerCase() + name.slice(1) : name);

/** The part behind at least half of a move, or null when there isn't one or another did about as much. */
export function mainCause<T extends { size: number }>(parts: T[], direction: number): T | null {
  const [first, second] = parts.map((part) => ({ part, push: part.size * direction })).sort((a, b) => b.push - a.push);
  const total = parts.reduce((sum, part) => sum + part.size, 0) * direction;
  return first.push > 0 && first.push >= total / 2 && first.push >= 1.3 * Math.max(0, second.push) ? first.part : null;
}

/**
 * When something pulled nearly as hard the other way, naming only the winner tells the wrong story: a stock can be up
 * with the market while the company itself lost half. Says both, or null when nothing pulled back that hard.
 */
export function tugOfWar(parts: { size: number; text: string }[], direction: number): string | null {
  const pushes = parts.map(({ size, text }) => ({ push: size * direction, text })).sort((a, b) => b.push - a.push);
  const [first, last] = [pushes[0], pushes[pushes.length - 1]];
  if (!(first.push > 0) || -last.push < first.push / 2) return null;
  // Two that pushed about as hard both get the credit
  const names = pushes[1].push >= 0.75 * first.push ? `${first.text} and ${pushes[1].text}` : first.text;
  const start = names[0].toUpperCase() + names.slice(1);
  return direction > 0 ? `${start} lifted it, but ${last.text} held it back.` : `${start} pulled it down, but ${last.text} held it up.`;
}

const dayName = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: date.slice(0, 4) === String(new Date().getFullYear()) ? undefined : "numeric", timeZone: "UTC" }).replace(" ", "\u00a0");

/** The two causes that pushed hardest the same way, when they did most of it between them. */
export function mainPair(parts: { size: number; text: string }[], direction: number): string | null {
  const pushes = parts.map(({ size, text }) => ({ push: size * direction, text })).filter(({ push }) => push > 0).sort((a, b) => b.push - a.push);
  const [first, second] = pushes;
  return second && first.push + second.push >= 0.75 * pushes.reduce((sum, { push }) => sum + push, 0) ? `mostly ${first.text} and ${second.text}` : null;
}

/** Under this, the market and sector say too little about a stock to be named as the cause of anything it does */
export const POOR_FIT = 0.2;

/** `when` finishes "Down 3.2%", as in "today" or "over the past month". */
export function explainMove(split: Explained, company: string, benchmarks: Benchmarks, when: string, sizes: Pick<Split, "market" | "sector" | "own"> = split, days: DaySplit[] = [], fit?: number | null): Said & { detail: string } {
  const percent = Math.abs(split.total * 100).toFixed(1);
  const headline = percent === "0.0" ? `Flat ${when}` : `${split.total > 0 ? "Up" : "Down"} ${percent}% ${when}`;

  const direction = Math.sign(split.total);
  const sectorName = benchmarks.sector && midSentence(benchmarks.sector.name);
  const isRough = fit != null && fit < POOR_FIT;
  const found = mainCause(
    [
      { size: sizes.market, cause: "market" as const, text: `mostly ${midSentence(benchmarks.market.name)}` },
      { size: sizes.sector, cause: "sector" as const, text: `mostly ${sectorName} doing ${direction > 0 ? "better" : "worse"} than the market` },
      { size: sizes.own, cause: "company" as const, text: `mostly ${company} itself` },
    ],
    direction,
  );
  const main = isRough && found?.cause !== "company" ? null : found;
  const isAhead = sizes.sector > 0;
  const tug =
    percent === "0.0" || isRough
      ? null
      : tugOfWar(
          [
            { size: sizes.market, text: midSentence(benchmarks.market.name) },
            { size: sizes.sector, text: `${sectorName} ${isAhead ? "beating" : "lagging"} the market` },
            { size: sizes.own, text: `${company} itself` },
          ],
          direction,
        );
  const cause = percent === "0.0" || (isRough && !main) ? "" : (main?.text ?? "with no single cause");

  const strays = Math.abs(split.own) / (split.usual || Infinity);
  const ownPart = `${possessive(company)} own part`;
  // A quiet month can have one loud day in it
  const loudest = days.length > 1 ? days.reduce((found, day) => (Math.abs(day.own) / day.usual > Math.abs(found.own) / found.usual ? day : found)) : null;
  const loud = loudest && Math.abs(loudest.own) >= 3 * loudest.usual ? loudest : null;
  const detail = loud
    ? `${ownPart} is ${strays >= 3 ? "far bigger than usual" : strays >= 2 ? "bigger than usual" : "within its normal range overall"}. Its most unusual day was ${dayName(loud.date)}: ${formatPart(loud.own)} on its own.`
    : strays >= 3
      ? `${ownPart} is far bigger than usual, so look for ${benchmarks.isForFund ? "" : "company "}news.`
      : strays >= 2
        ? `${ownPart} is bigger than usual.`
        : `${ownPart} is within its normal range, so there may be no news behind it.`;

  if (tug) return { headline: `${headline}. ${tug}`, detail };
  return { headline: cause ? `${headline}, ${cause}.` : `${headline}.`, cause: cause ? main?.cause : undefined, detail };
}

/** What the market itself did beside the stock's share of it, since one stock can swing twice as hard as the other. */
export function describeFollowing(split: Stretch, company: string, benchmarks: Benchmarks): string {
  const { marketMove, follows } = split;
  const itself = `${benchmarks.market.name} itself ${Math.abs(marketMove) < 0.0005 ? "was flat" : `${marketMove > 0 ? "rose" : "fell"} ${Math.abs(marketMove * 100).toFixed(1)}%`}`;
  if (follows < 0.1) return `${itself}. ${company} hardly followed it in the year before.`;
  return `${itself}. In the year before, ${company} moved ${follows > 0.9 && follows < 1.1 ? "about as much" : `about ${follows.toFixed(1)} times as much`}.`;
}

/** The same for a whole portfolio, in dollars. `contrast` is said when nothing did most of it. `money` writes an amount without its sign. */
export function explainPortfolio(parts: MoneyParts, before: number, when: string, money: (amount: number) => string, currency = "the US dollar", contrast?: string): Said {
  const total = totalOf(parts);
  if (Math.abs(total) < 0.5) return { headline: `Flat ${when}.` };
  const main = mainCause(
    [
      { size: parts.market, cause: "market" as const, text: "mostly the market" },
      { size: parts.sector, cause: "sector" as const, text: "mostly the sectors you’re in" },
      { size: parts.own, cause: "company" as const, text: "mostly your companies themselves" },
      { size: parts.currency, cause: undefined, text: `mostly ${currency}` },
      { size: parts.timing, cause: undefined, text: "mostly the timing of your trades" },
      { size: parts.unknown, cause: undefined, text: "mostly from stocks that couldn’t be split" },
    ],
    Math.sign(total),
  );
  // Without one cause, the two that pushed hardest the same way say more than nothing
  const named = [
    { size: parts.market, text: "the market" },
    { size: parts.sector, text: "your sectors" },
    { size: parts.own, text: "your companies" },
    { size: parts.currency, text: currency },
  ];
  const pair = mainPair(named, Math.sign(total));
  const tug = tugOfWar([...named, { size: parts.timing, text: "the timing of your trades" }, { size: parts.unknown, text: "stocks that couldn’t be split" }], Math.sign(total));
  const percent = Math.abs((total / before) * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const moved = `${total > 0 ? "Up" : "Down"} ${money(Math.abs(total))} (${percent}%) ${when}`;
  if (tug && (main || !contrast)) return { headline: `${moved}. ${tug}` };
  return { headline: main ? `${moved}, ${main.text}.` : contrast ? `${moved}. ${contrast}` : `${moved}, ${pair ?? "with no single cause"}.`, cause: main?.cause };
}
