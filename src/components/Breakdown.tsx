// The parts of a move, drawn end to end: each bar starts where the one above it ended.
import type { Cause, Said } from "../explainMove";

export type BreakdownRow = { name: string; part: number; cause?: Cause; /** How long to draw it, when that isn't the part itself */ size?: number };

/** One colour per cause, the same on every screen */
export const causeColour: Record<Cause, string> = { market: "bg-market", sector: "bg-sector", company: "bg-company" };

const underline: Record<Cause, string> = { market: "decoration-market", sector: "decoration-sector", company: "decoration-company" };

/** The sentence a split comes down to, with its cause underlined in the colour of that cause's bar. */
export function Headline({ said }: { said: Said }) {
  const { cause } = said;
  // Keeps "Jun 24" on one line
  const headline = said.headline.replace(/\b([A-Z][a-z]{2}) (\d)/g, "$1\u00a0$2");
  const at = cause ? headline.lastIndexOf(", mostly ") + ", mostly ".length : headline.length;
  return (
    <>
      {headline.slice(0, at)}
      {cause && <span class={`underline decoration-[3px] underline-offset-[5px] ${underline[cause]}`}>{headline.slice(at, -1)}</span>}
      {cause && "."}
    </>
  );
}

export function Breakdown({ rows, format }: { rows: BreakdownRow[]; format: (part: number) => string }) {
  let from = 0;
  const bars = rows.map((row) => {
    const start = from;
    from += row.size ?? row.part;
    return { ...row, start, end: from };
  });
  const low = Math.min(0, ...bars.map((bar) => bar.end));
  const span = Math.max(0, ...bars.map((bar) => bar.end)) - low || 1;
  const at = (value: number) => `${((value - low) / span) * 100}%`;

  return (
    <dl class="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2.5 text-sm">
      {bars.map((bar) => (
        <div key={bar.name} class="contents">
          <dt class={bar.cause === "company" ? "font-medium text-ink" : "text-ink-soft"}>{bar.name}</dt>
          <dd class="relative h-6" aria-hidden="true">
            <span class="absolute inset-y-[-4px] w-px bg-line-strong" style={{ left: at(0) }} />
            <span
              class={`absolute inset-y-0 min-w-0.5 rounded-[2px] transition-[left,width] duration-300 ease-out-quart ${bar.cause ? causeColour[bar.cause] : "bg-ink-faint"}`}
              style={{ left: at(Math.min(bar.start, bar.end)), width: `${(Math.abs(bar.end - bar.start) / span) * 100}%` }}
            />
          </dd>
          <dd class={`text-right font-medium tabular-nums ${bar.part >= 0 ? "text-up" : "text-down"}`}>{format(bar.part)}</dd>
        </div>
      ))}
    </dl>
  );
}
