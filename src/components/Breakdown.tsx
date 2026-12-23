// The parts of a move, drawn end to end: each bar starts where the one above it ended.
export type BreakdownRow = { name: string; part: number; strong?: boolean };

export function Breakdown({ rows, format }: { rows: BreakdownRow[]; format: (part: number) => string }) {
  let from = 0;
  const bars = rows.map((row) => {
    const start = from;
    from += row.part;
    return { ...row, start, end: from };
  });
  const low = Math.min(0, ...bars.map((bar) => bar.end));
  const span = Math.max(0, ...bars.map((bar) => bar.end)) - low || 1;
  const at = (value: number) => `${((value - low) / span) * 100}%`;

  return (
    <dl class="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2 text-xs">
      {bars.map((bar) => (
        <div key={bar.name} class="contents">
          <dt class={bar.strong ? "font-medium text-ink" : "text-ink-muted"}>{bar.name}</dt>
          <dd class="relative h-3" aria-hidden="true">
            <span class="absolute inset-y-[-4px] w-px bg-line-strong" style={{ left: at(0) }} />
            <span
              class={`absolute inset-y-0 min-w-0.5 rounded-[2px] transition-[left,width] duration-300 ease-out-quart ${bar.part >= 0 ? "bg-up" : "bg-down"} ${bar.strong ? "" : "opacity-45"}`}
              style={{ left: at(Math.min(bar.start, bar.end)), width: `${(Math.abs(bar.part) / span) * 100}%` }}
            />
          </dd>
          <dd class={`text-right font-medium tabular-nums ${bar.part >= 0 ? "text-up" : "text-down"}`}>{format(bar.part)}</dd>
        </div>
      ))}
    </dl>
  );
}
