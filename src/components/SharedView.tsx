// Someone else's portfolio, explained from the percentages in a link.
import { explainShared, type SharedMove } from "../shared";
import { formatPart } from "../explainMove";
import { store } from "../state";
import { Breakdown, Headline, type BreakdownRow } from "./Breakdown";
import { dayLabel } from "./PortfolioChart";
import { btn, label, size } from "./ui";

export function SharedView({ move }: { move: SharedMove }) {
  const { from, to, parts, versus, chance, yardstick, currency, isSample } = move;
  const when = from === to ? `on ${dayLabel(to, true)}` : `from ${dayLabel(from, true)} to ${dayLabel(to, true)}`;
  const rows: BreakdownRow[] = [
    { name: "The market", part: parts.market, cause: "market" },
    { name: "Sectors", part: parts.sector, cause: "sector" },
    { name: "The companies themselves", part: parts.own, cause: "company" },
    { name: currency === "CAD" ? "US dollar" : "Canadian dollar", part: parts.currency },
    { name: "Trade timing and fees", part: parts.timing },
    { name: "Too early to split", part: parts.unknown },
  ];
  return (
    <div class="h-full overflow-y-auto">
      <div class="mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-16">
        <h2 class={label}>{isSample ? "A sample portfolio" : "A shared portfolio"}</h2>
        <p class="mt-3 text-3xl leading-tight font-semibold tracking-[-0.02em] sm:text-4xl sm:leading-[1.18] text-balance text-ink"><Headline said={explainShared(move, when)} /></p>
        {versus !== null && Math.abs(versus) >= 0.0005 && (
          <p class="mt-2 text-sm text-ink-muted">
            {formatPart(Math.abs(versus)).slice(1)} {versus > 0 ? "better" : "worse"} than the same money in {yardstick}, one fund that holds the whole world’s stocks.
          </p>
        )}
        <div class="mt-8">
          <Breakdown rows={rows.filter((row) => row.cause || Math.abs(row.part) >= 0.0005)} format={formatPart} />
        </div>
        {chance !== null && (
          <p class="mt-6 text-sm leading-relaxed text-ink-muted">
            Chance alone would move the companies’ own part that far {chance < 0.01 ? "less than 1%" : `about ${Math.round(chance * 100)}%`} of the time.
          </p>
        )}
        <div class="mt-10 border-t border-line pt-6">
          <p class="text-sm font-medium text-ink">Was it your stocks, or the whole market?</p>
          <button type="button" onClick={() => store.open(null)} class={`${btn.primary} ${size.md} mt-3`}>
            See your own
          </button>
          <p class="mt-6 text-xs text-ink-subtle">These percentages come from the link itself, so TrackMarket can’t vouch for them.</p>
        </div>
      </div>
    </div>
  );
}
