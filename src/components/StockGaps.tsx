// How far each stock put someone ahead of the same money in the market fund, or behind it.
import { companyName } from "../format";
import type { Stock } from "../stocks";

export type Gap = { stock: Stock; gap: number; isSold: boolean; canOpen: boolean };

type StockGapsProps = {
  gaps: Gap[];
  /** What the stocks don't account for: the fund itself, and money that sat in cash */
  rest: { name: string; gap: number };
  money: (amount: number) => string;
  onOpen: (symbol: string) => void;
};

const grid = "grid w-full grid-cols-[7.5rem_1fr_4.75rem] items-center gap-x-3 sm:grid-cols-[12rem_1fr_6rem] sm:gap-x-5";

export function StockGaps({ gaps, rest, money, onOpen }: StockGapsProps) {
  const all = [...gaps.map(({ gap }) => gap), rest.gap];
  const low = Math.min(0, ...all);
  const span = Math.max(0, ...all) - low || 1;
  const zero = (-low / span) * 100;
  const bar = (gap: number) => (
    <span class="relative h-3.5" aria-hidden="true">
      <span class="absolute -inset-y-3 w-px bg-line-strong" style={{ left: `${zero}%` }} />
      <span class={`absolute inset-y-0 min-w-0.5 rounded-[2px] ${gap < 0 ? "bg-down" : "bg-up"}`} style={{ left: `${((Math.min(0, gap) - low) / span) * 100}%`, width: `${(Math.abs(gap) / span) * 100}%` }} />
    </span>
  );
  const signed = (gap: number) => `${gap < 0 ? "−" : "+"}${money(Math.abs(gap))}`;
  return (
    <div class="text-sm">
      <div class={`${grid} pb-1.5 text-xs text-ink-subtle`} aria-hidden="true">
        <span />
        <span class="relative h-4">
          {low < 0 && <span class="absolute" style={{ right: `calc(${100 - zero}% + 8px)` }}>{zero >= 15 && "Behind"}</span>}
          <span class="absolute" style={{ left: `calc(${zero}% + 8px)` }}>{zero <= 85 && "Ahead"}</span>
        </span>
      </div>
      <ul class="divide-y divide-line border-y border-line">
        {gaps.map(({ stock, gap, isSold, canOpen }) => (
          <li key={stock.symbol}>
            <button type="button" disabled={!canOpen} onClick={() => onOpen(stock.symbol)} class={`${grid} h-11 text-left transition-colors enabled:hover:bg-raised disabled:cursor-default sm:h-9`}>
              <span class="flex min-w-0 items-baseline gap-2">
                <span class="truncate font-medium text-ink">{companyName(stock.name).replace(/ of Canada$/, "")}</span>
                {isSold && <span class="text-xs text-ink-subtle">sold</span>}
              </span>
              {bar(gap)}
              <span class="text-right font-semibold tabular-nums text-ink">{signed(gap)}</span>
            </button>
          </li>
        ))}
        {Math.abs(rest.gap) >= 0.5 && (
          <li class={`${grid} h-11 text-ink-muted sm:h-9`}>
            <span class="truncate">{rest.name}</span>
            {bar(rest.gap)}
            <span class="text-right tabular-nums">{signed(rest.gap)}</span>
          </li>
        )}
      </ul>
    </div>
  );
}
