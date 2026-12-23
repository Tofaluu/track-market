// Shows how much of a move was the whole market, how much the sector, and how much the company itself.
import type { ComponentChildren } from "preact";
import { addUp, type DaySplit } from "../attribution";
import type { Benchmarks } from "../benchmarks";
import { describeFollowing, explainMove, formatPart } from "../explainMove";
import { Breakdown, Headline } from "./Breakdown";
import { HowItWorks } from "./HowItWorks";

type WhyItMovedProps = {
  days: DaySplit[];
  company: string;
  benchmarks: Benchmarks;
  /** Finishes "Down 3.2%", as in "today" or "over the past month" */
  when: string;
  /** Paid over these days, as a fraction of the price they started from */
  dividends?: number;
  newsLink?: string;
  onCopyLink?: () => void;
  children?: ComponentChildren;
};

export function WhyItMoved({ days, company, benchmarks, when, dividends = 0, newsLink, onCopyLink, children }: WhyItMovedProps) {
  const split = addUp(days);
  const { detail, ...said } = explainMove(split, company, benchmarks, when);

  const isExaggerated = days.length > 20 && Math.max(Math.abs(split.market), Math.abs(split.sector), Math.abs(split.own)) > 1.3 * Math.abs(split.total);
  const withoutCompany = days.reduce((worth, day) => worth * (1 + day.market + day.sector), 1) - 1;

  return (
    <section aria-label="Why it moved" class="shrink-0 pb-4">
      <p class="mb-2 max-w-[44ch] text-xl leading-snug font-semibold tracking-[-0.01em] text-balance text-ink sm:text-2xl" aria-live="polite">
        <Headline said={said} />
      </p>
      <p class="text-sm leading-relaxed text-ink-muted">
        {isExaggerated && `Following only its market${benchmarks.sector ? " and sector" : ""}, it would have ${withoutCompany < 0 ? "fallen" : "risen"} ${Math.abs(withoutCompany * 100).toFixed(1)}%. `}
        {detail} {dividends >= 0.0005 && `Dividends added ${(dividends * 100).toFixed(1)}% on top. `}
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
        {!benchmarks.sector && ` There’s no fund for its sector, so anything the whole sector did counts as ${company} itself.`}
        {isExaggerated && (
          <> Each day counts by the price going into it, so over a long stretch one part can be bigger than the whole move.</>
        )}
      </p>
      {children}
      <HowItWorks />
    </section>
  );
}
