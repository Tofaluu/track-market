// Shows how much of a move was the whole market, how much the sector, and how much the company itself.
import type { ComponentChildren } from "preact";
import { addUp, type DaySplit } from "../attribution";
import type { Benchmarks } from "../benchmarks";
import { describeFollowing, explainMove, formatPart } from "../explainMove";
import { Breakdown } from "./Breakdown";
import { HowItWorks } from "./HowItWorks";

type WhyItMovedProps = {
  days: DaySplit[];
  company: string;
  benchmarks: Benchmarks;
  /** Finishes "Down 3.2%", as in "today" or "over the past month" */
  when: string;
  newsLink?: string;
  onCopyLink?: () => void;
  children?: ComponentChildren;
};

export function WhyItMoved({ days, company, benchmarks, when, newsLink, onCopyLink, children }: WhyItMovedProps) {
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
        {onCopyLink && (
          <button type="button" onClick={onCopyLink} class="ml-3 whitespace-nowrap underline decoration-ink-faint underline-offset-[3px] hover:text-ink hover:decoration-ink">
            Copy link
          </button>
        )}
      </p>
      <div class="mt-3">
        <Breakdown
          format={formatPart}
          rows={[
            { name: benchmarks.market.name, part: split.market, cause: "market" },
            ...(benchmarks.sector ? [{ name: benchmarks.sector.name, part: split.sector, cause: "sector" as const }] : []),
            { name: `${company} itself`, part: split.own, cause: "company" },
          ]}
        />
      </div>
      <p class="mt-3 text-xs text-ink-subtle">{describeFollowing(split, company, benchmarks)} Compared with {[benchmarks.market.symbol, benchmarks.sector?.symbol].filter(Boolean).join(" and ")}.
        {days.length > 20 && Math.max(Math.abs(split.market), Math.abs(split.sector), Math.abs(split.own)) > 1.3 * Math.abs(split.total) && (
          <> Each day counts by the price going into it, so over a long stretch one part can be bigger than the whole move.</>
        )}
      </p>
      {children}
      <HowItWorks />
    </section>
  );
}
