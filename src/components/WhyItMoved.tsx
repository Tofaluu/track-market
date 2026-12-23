// Shows how much of a move was the whole market, how much the sector, and how much the company itself.
import type { ComponentChildren } from "preact";
import { addUp, factorsOf, type DaySplit } from "../attribution";
import type { Benchmarks } from "../benchmarks";
import { describeFollowing, explainMove, formatPart } from "../explainMove";
import { Breakdown, Headline } from "./Breakdown";
import { HowItWorks } from "./HowItWorks";

/** In trading days, a little over half a year */
const LONG = 130;

type Move = {
  days: DaySplit[];
  company: string;
  benchmarks: Benchmarks;
  /** Finishes "Down 3.2%", as in "today" or "over the past month" */
  when: string;
  /** How much of its daily movement the market and sector explain, from 0 to 1 */
  fit?: number | null;
};
const POOR_FIT = 0.2;

function read({ days, company, benchmarks, when }: Move) {
  const split = addUp(days);
  // Added up over years, one part can come to −293%. Multiplied, each one stays a change that could happen.
  const factors = days.length > LONG ? factorsOf(days) : null;
  const sizes = factors ? { market: Math.log(factors.market), sector: Math.log(factors.sector), own: Math.log(factors.own) } : split;
  return { split, factors, sizes, ...explainMove(split, company, benchmarks, when, sizes, days) };
}

type HeadlineProps = {
  move: Move;
  /** Paid over these days, as a fraction of the price they started from */
  dividends?: number;
  newsLink?: string;
  onCopyLink?: () => void;
};

/** What moved it, in a sentence. The chart goes between this and the parts. */
export function MoveHeadline({ move, dividends = 0, newsLink, onCopyLink }: HeadlineProps) {
  const { factors, detail, headline, cause } = read(move);
  const { sector } = move.benchmarks;
  const said = { headline, cause };
  return (
    <div class="shrink-0 pb-4">
      <p class="mb-2 max-w-[44ch] text-xl leading-snug font-semibold tracking-[-0.01em] text-balance text-ink sm:text-2xl" aria-live="polite">
        <Headline said={said} />
      </p>
      <p class="text-sm leading-relaxed text-ink-muted">
        {factors && `With only its market${sector ? " and sector" : ""}, it would have ${factors.market * factors.sector < 1 ? "fallen" : "risen"} ${Math.abs((factors.market * factors.sector - 1) * 100).toFixed(1)}%. `}
        {!factors && `${detail} `}
        {move.fit != null && move.fit < POOR_FIT && `Its market${sector ? " and sector" : ""} explain${sector ? "" : "s"} ${move.fit < 0.01 ? "almost none" : `only ${Math.round(move.fit * 100)}%`} of its daily moves, so take this split as rough. `}
        {dividends >= 0.0005 && `Dividends added ${(dividends * 100).toFixed(1)}% on top. `}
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
    </div>
  );
}

export function MoveParts({ move, children }: { move: Move; children?: ComponentChildren }) {
  const { split, factors, sizes } = read(move);
  const { days, company, benchmarks } = move;
  const { sector } = benchmarks;
  const row = (part: "market" | "sector" | "own") => (factors ? { part: factors[part] - 1, size: sizes[part] } : { part: split[part] });
  const times = (factor: number) => factor.toFixed(2);
  const isBeforeFund = sector?.since !== undefined && days[0].date < sector.since;

  return (
    <div class="mt-5 shrink-0">
      <div>
        <Breakdown
          total={split.total}
          format={formatPart}
          rows={[
            { name: benchmarks.market.name, ...row("market"), cause: "market" },
            ...(benchmarks.sector ? [{ name: benchmarks.sector.name, ...row("sector"), cause: "sector" as const }] : []),
            { name: `${company} itself`, ...row("own"), cause: "company" },
          ]}
        />
      </div>
      <p class="mt-3 text-xs text-ink-subtle">{describeFollowing(split, company, benchmarks)}{move.fit != null && move.fit >= POOR_FIT && ` ${benchmarks.sector ? "The two explain" : "It explains"} about ${Math.round(move.fit * 100)}% of its daily moves over the past year.`} Compared with {[benchmarks.market.symbol, benchmarks.sector?.symbol].filter(Boolean).join(" and ")}.
        {!benchmarks.sector && !benchmarks.isForFund && ` There’s no fund for its sector, so anything the whole sector did counts as ${company} itself.`}
        {isBeforeFund && (sector.before ? ` Before ${sector.symbol} existed, with ${sector.before}.` : ` ${sector.symbol} is newer than that, so what the sector did before it counts as ${company} itself.`)}
        {factors && ` Over this long, the parts multiply: ${times(factors.market)}${sector ? ` × ${times(factors.sector)}` : ""} × ${times(factors.own)} = ${times(1 + split.total)}.`}
      </p>
      {children}
      <HowItWorks />
    </div>
  );
}
