// Shows how much of a move was the whole market, how much the sector, and how much the company itself.
import { addUp, type DaySplit } from "../attribution";
import type { Benchmarks } from "../benchmarks";
import { explainMove, formatPart } from "../explainMove";

type WhyItMovedProps = {
  days: DaySplit[];
  company: string;
  benchmarks: Benchmarks;
  /** Finishes "Down 3.2%", as in "today" or "over the past month" */
  when: string;
  newsLink?: string;
};

export function WhyItMoved({ days, company, benchmarks, when, newsLink }: WhyItMovedProps) {
  const split = addUp(days);
  const { headline, detail } = explainMove(split, company, benchmarks, when);

  // Each bar starts where the one above it ended, so the last one ends on the total
  let from = 0;
  const rows = [
    { name: benchmarks.market.name, part: split.market },
    ...(benchmarks.sector ? [{ name: benchmarks.sector.name, part: split.sector }] : []),
    { name: `${company} itself`, part: split.own, isOwn: true },
  ].map((row) => {
    const start = from;
    from += row.part;
    return { ...row, start, end: from };
  });
  const low = Math.min(0, ...rows.map((row) => row.end));
  const high = Math.max(0, ...rows.map((row) => row.end));
  const at = (value: number) => `${((value - low) / (high - low || 1)) * 100}%`;

  return (
    <section aria-label="Why it moved" class="shrink-0 pb-4">
      <p class="text-sm leading-relaxed text-ink-muted" aria-live="polite">
        <strong class="font-semibold text-ink">{headline}</strong> {detail}{" "}
        {newsLink && (
          <a href={newsLink} target="_blank" rel="noreferrer" class="whitespace-nowrap text-ink underline decoration-ink-faint underline-offset-[3px] hover:decoration-ink">
            Find the news<span class="sr-only"> (opens a new tab)</span>
          </a>
        )}
      </p>
      <dl class="mt-2.5 grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1.5 text-xs">
        {rows.map((row) => (
          <div key={row.name} class="contents">
            <dt class={row.isOwn ? "font-medium text-ink" : "text-ink-muted"}>{row.name}</dt>
            <dd class="relative h-3" aria-hidden="true">
              <span class="absolute inset-y-[-3px] w-px bg-line-strong" style={{ left: at(0) }} />
              <span
                class={`absolute inset-y-0 min-w-0.5 rounded-[2px] transition-[left,width] duration-300 ease-out-quart ${row.part >= 0 ? "bg-up" : "bg-down"} ${row.isOwn ? "" : "opacity-45"}`}
                style={{ left: at(Math.min(row.start, row.end)), width: `${(Math.abs(row.part) / (high - low || 1)) * 100}%` }}
              />
            </dd>
            <dd class={`text-right font-medium tabular-nums ${row.part >= 0 ? "text-up" : "text-down"}`}>{formatPart(row.part)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
