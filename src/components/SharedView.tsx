// Someone else's portfolio, explained from the percentages in a link.
import { explainShared, type SharedMove } from "../shared";
import { totalOf } from "../portfolioMove";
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
    { name: "Couldn’t be split", part: parts.unknown },
  ];
  return (
    <div class="h-full overflow-y-auto">
      <div class="mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-16">
        <h2 class={label}>{isSample ? "A sample portfolio" : "A shared portfolio"}</h2>
        <p class="mt-3 text-3xl leading-tight font-semibold tracking-[-0.02em] sm:text-4xl sm:leading-[1.18] text-balance text-ink"><Headline said={explainShared(move, when)} /></p>
        {versus !== null && Math.abs(versus) >= 0.0005 && (
          <p class="mt-2 text-sm text-ink-muted">
            {formatPart(Math.abs(versus)).slice(1, -1)} percentage points {versus > 0 ? "better" : "worse"} than the same money left in {yardstick}, one fund that holds the whole world’s stocks.
          </p>
        )}
        <div class="mt-8">
          <Breakdown rows={rows.filter((row) => row.cause || Math.abs(row.part) >= 0.0005)} total={totalOf(parts)} format={formatPart} />
        </div>
        {move.line && <Line line={exactEnds(move.line, totalOf(parts), versus)} from={from} to={to} yardstick={yardstick} />}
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

/** The line is stored in rougher steps than the headline, so its ends are taken from there. */
const exactEnds = ({ yours, fund }: NonNullable<SharedMove["line"]>, total: number, versus: number | null) => ({
  yours: [...yours.slice(0, -1), total],
  fund: versus === null ? fund : [...fund.slice(0, -1), total - versus],
});

function Line({ line: { yours, fund }, from, to, yardstick }: { line: NonNullable<SharedMove["line"]>; from: string; to: string; yardstick: string }) {
  const all = [0, ...yours, ...fund];
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const [width, height] = [640, 180];
  const y = (gain: number) => 8 + ((high - gain) / (high - low || 1)) * (height - 16);
  const path = (series: number[]) => series.map((gain, i) => `${i ? "L" : "M"}${((i / (series.length - 1)) * width).toFixed(1)},${y(gain).toFixed(1)}`).join("");
  const key = (name: string, series: number[], stroke: string, dash?: string) => (
    <span class="flex items-center gap-2">
      <svg class="h-2 w-4" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" class={stroke} stroke-width="2" stroke-dasharray={dash} /></svg>
      {name} <strong class="font-medium tabular-nums text-ink">{formatPart(series[series.length - 1])}</strong>
    </span>
  );
  return (
    <figure class="mt-8">
      <figcaption class="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-muted">
        {key("This portfolio", yours, "stroke-ink")}
        {key(`Same money in ${yardstick}`, fund, "stroke-ink-muted", "3 3")}
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" class="mt-3 block h-44 w-full" aria-hidden="true">
        <line x1="0" x2={width} y1={y(0)} y2={y(0)} class="stroke-line-strong" vector-effect="non-scaling-stroke" />
        <path d={path(fund)} fill="none" class="stroke-ink-muted" stroke-width="1.25" stroke-dasharray="3 4" vector-effect="non-scaling-stroke" />
        <path d={path(yours)} fill="none" class="stroke-ink" stroke-width="1.75" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      </svg>
      <div class="mt-1 flex justify-between text-2xs text-ink-subtle">
        <span>{dayLabel(from, true)}</span>
        <span>{dayLabel(to, true)}</span>
      </div>
    </figure>
  );
}
