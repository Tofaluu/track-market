// Shows how much of a move was the whole market, how much the sector, and how much the company itself.
import { addUp, type DaySplit } from "../attribution";
import type { Benchmarks } from "../benchmarks";
import { explainMove, formatPart } from "../explainMove";
import { Breakdown } from "./Breakdown";
import { HowItWorks } from "./HowItWorks";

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
      <div class="mt-3">
        <Breakdown
          format={formatPart}
          rows={[
            { name: benchmarks.market.name, part: split.market },
            ...(benchmarks.sector ? [{ name: benchmarks.sector.name, part: split.sector }] : []),
            { name: `${company} itself`, part: split.own, strong: true },
          ]}
        />
      </div>
      <HowItWorks />
    </section>
  );
}
