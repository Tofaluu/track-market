// Puts a split move into a sentence or two.
import type { Split } from "./attribution";
import type { Benchmarks } from "./benchmarks";

type Explained = Split & { usual: number };

export const formatPart = (part: number) => `${part >= 0 ? "+" : "−"}${Math.abs(part * 100).toFixed(1)}%`;

/** Names are written to start a row; mid-sentence only proper nouns keep their capital. */
const midSentence = (name: string) => (/^(Canadian|Bitcoin)/.test(name) ? name : name[0].toLowerCase() + name.slice(1));

/** `when` finishes "Down 3.2%", as in "today" or "over the past month". */
export function explainMove(split: Explained, company: string, benchmarks: Benchmarks, when: string): { headline: string; detail: string } {
  const percent = Math.abs(split.total * 100).toFixed(1);
  const headline = percent === "0.0" ? `Flat ${when}` : `${split.total > 0 ? "Up" : "Down"} ${percent}% ${when}`;

  const direction = Math.sign(split.total);
  const sectorName = benchmarks.sector && midSentence(benchmarks.sector.name);
  const parts = [
    { size: split.market * direction, text: `mostly ${midSentence(benchmarks.market.name)}` },
    { size: split.sector * direction, text: `mostly ${sectorName} doing ${direction > 0 ? "better" : "worse"} than the market` },
    { size: split.own * direction, text: `mostly ${company} itself` },
  ].sort((a, b) => b.size - a.size);
  // With two parts about the same size, "mostly" would be a guess
  const isClear = parts[0].size > 0 && parts[0].size >= 1.3 * Math.max(0, parts[1].size);
  const cause = percent === "0.0" ? "" : isClear ? parts[0].text : "with no single cause";

  const strays = Math.abs(split.own) / (split.usual || Infinity);
  const ownPart = `${company}’s own part`;
  const detail =
    strays >= 3
      ? `${ownPart} is far bigger than usual, so look for company news.`
      : strays >= 2
        ? `${ownPart} is bigger than usual.`
        : `${ownPart} is within its normal range.`;

  return { headline: cause ? `${headline}, ${cause}.` : `${headline}.`, detail };
}
