// The account's value over time against the same money in one fund.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

type PortfolioChartProps = {
  dates: string[];
  values: number[];
  yardstick: number[];
  /** Money put in on each day */
  deposits: number[];
  money: (amount: number) => string;
  /** The stretch being explained, as places in `dates` */
  range: { from: number; to: number } | null;
  onRange: (range: { from: number; to: number } | null) => void;
  onShare: () => void;
  /** Sits beside the legend */
  children?: ComponentChildren;
};

const PADDING = { top: 10, right: 56, bottom: 24, left: 2 };

/** Round steps for the money axis, about five of them. */
export function stepsBetween(low: number, high: number): number[] {
  const rough = (high - low) / 6 || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((size) => size * power).find((size) => size >= rough)!;
  return Array.from({ length: Math.floor(high / step) - Math.ceil(low / step) + 1 }, (_, i) => (Math.ceil(low / step) + i) * step);
}
const shortMoney = (amount: number, step: number) =>
  Math.abs(amount) >= 10_000 && step >= 100 ? `$${(amount / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k` : `$${amount.toLocaleString("en-US", { maximumFractionDigits: step < 1 ? 2 : 0 })}`;

/** The space between two lines, split into where the first is above and where it's below. */
function gapPaths(yours: number[], fund: number[], x: (i: number) => number, y: (value: number) => number): { above: string; below: string } {
  const paths = { above: "", below: "" };
  const add = (from: number, a: [number, number], to: number, b: [number, number], isAbove: boolean) => {
    paths[isAbove ? "above" : "below"] += `M${x(from).toFixed(1)},${y(a[0]).toFixed(1)}L${x(to).toFixed(1)},${y(b[0]).toFixed(1)}V${y(b[1]).toFixed(1)}L${x(from).toFixed(1)},${y(a[1]).toFixed(1)}Z`;
  };
  for (let i = 1; i < yours.length; i++) {
    const [before, after] = [yours[i - 1] - fund[i - 1], yours[i] - fund[i]];
    const [a, b]: [number, number][] = [[yours[i - 1], fund[i - 1]], [yours[i], fund[i]]];
    if (before * after >= 0) add(i - 1, a, i, b, before + after >= 0);
    else {
      // Split where they cross, so neither colour spills past it
      const at = before / (before - after);
      const level = yours[i - 1] + (yours[i] - yours[i - 1]) * at;
      add(i - 1, a, i - 1 + at, [level, level], before > 0);
      add(i - 1 + at, [level, level], i, b, after > 0);
    }
  }
  return paths;
}

/** Leaves the year out when it's this one. */
export const dayLabel = (date: string, withYear = date.slice(0, 4) !== String(new Date().getFullYear())) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: withYear ? "numeric" : undefined, timeZone: "UTC" });

export function PortfolioChart({ dates, values, yardstick, deposits, money, range, onRange, onShare, children }: PortfolioChartProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hovered, setHovered] = useState<number | null>(null);
  const dragFrom = useRef<number | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.floor(entry.contentRect.width))));
    observer.observe(boxRef.current!);
    return () => observer.disconnect();
  }, []);

  const isShort = window.innerHeight < 800;
  const height = isShort ? 200 : 250;
  const all = [...values, ...yardstick];
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const room = (high - low) * 0.08 || 1;
  const plotWidth = width - PADDING.left - PADDING.right;
  const plotHeight = height - PADDING.top - PADDING.bottom;
  const x = (i: number) => PADDING.left + (i / Math.max(1, dates.length - 1)) * plotWidth;
  const y = (value: number) => PADDING.top + ((high + room - value) / (high - low + 2 * room)) * plotHeight;
  const path = (series: number[]) => series.map((value, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join("");

  const gap = yardstick.length > 0 ? gapPaths(values, yardstick, x, y) : null;
  const steps = stepsBetween(low - room, high + room);
  // A label for each new month, or each new year on a long record
  const isLong = dates.length > 400;
  const periodOf = (date: string) => date.slice(0, isLong ? 4 : 7);
  const starts = dates.flatMap((date, i) => (i > 0 && periodOf(date) !== periodOf(dates[i - 1]) ? [{ date, i }] : []));
  const labels = dates.length < 40 ? [0, dates.length - 1].map((i) => ({ i, text: dayLabel(dates[i]) })) : starts.filter(({ i }) => x(i) > 24 && x(i) < plotWidth - 10).filter((_, n, all) => n % Math.ceil((all.length * 44) / plotWidth) === 0).map(({ date, i }) => ({ i, text: isLong ? date.slice(0, 4) : new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) }));

  const shown = Math.min(hovered ?? dates.length - 1, dates.length - 1);
  const inside = (index: number) => Math.max(0, Math.min(dates.length - 1, index));
  const dayAt = (event: PointerEvent) => inside(Math.round(((event.clientX - boxRef.current!.getBoundingClientRect().left - PADDING.left) / plotWidth) * (dates.length - 1)));
  const select = (from: number, to: number) => onRange(from === to ? null : { from: Math.min(from, to), to: Math.max(from, to) });
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step) {
      const to = inside(shown + step);
      // Shift and the arrows stretch a selection, as they do in text
      if (event.shiftKey) select((dragFrom.current ??= shown), to);
      else dragFrom.current = null;
      setHovered(to);
    } else if (event.key === "Escape") {
      dragFrom.current = null;
      setHovered(null);
      onRange(null);
    }
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <figure>
      <figcaption class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div class="flex flex-wrap gap-x-5 gap-y-1 text-[0.8125rem] text-ink-muted" aria-live="polite">
        <span class="flex items-center gap-2">
          <svg class="h-2 w-4" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" class="stroke-ink" stroke-width="2" /></svg>
          You <strong class="font-medium tabular-nums text-ink">{money(values[shown])}</strong>
        </span>
        {yardstick.length > 0 && (
          <span class="flex items-center gap-2">
            <svg class="h-2 w-4" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" class="stroke-ink-muted" stroke-width="1.5" stroke-dasharray="3 3" /></svg>
            Same money in the market <strong class="font-medium tabular-nums text-ink">{money(yardstick[shown])}</strong>
          </span>
        )}
        {deposits.some((amount, i) => i > 0 && amount > 0) && (
          <span class="flex items-center gap-2">
            <svg class="h-2 w-2" aria-hidden="true"><path d="M4 0 8 8H0Z" class="fill-ink-subtle" /></svg>
            Money added {hovered !== null && shown > 0 && deposits[shown] > 0 && <strong class="font-medium tabular-nums text-ink">{money(deposits[shown])}</strong>}
          </span>
        )}
        {hovered !== null && (
          <span class="tabular-nums text-ink-subtle">
            {dayLabel(dates[shown], true)}
            {yardstick.length > 0 && `: ${money(Math.abs(values[shown] - yardstick[shown]))} ${values[shown] >= yardstick[shown] ? "ahead" : "behind"}`}
          </span>
        )}
        </div>
        <div class="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-nowrap">{children}</div>
      </figcaption>
      <div
        ref={boxRef}
        tabIndex={0}
        role="group"
        aria-label="Account value over time. Use the arrow keys to read each day, with Shift to pick a stretch."
        class="mt-2 cursor-crosshair select-none"
        style={{ touchAction: "pan-y" }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          boxRef.current!.setPointerCapture(event.pointerId);
          dragFrom.current = dayAt(event);
        }}
        onPointerMove={(event) => {
          const day = dayAt(event);
          setHovered(day);
          if (dragFrom.current !== null && event.buttons > 0 && day !== dragFrom.current) select(dragFrom.current, day);
        }}
        onPointerUp={(event) => {
          // A click without a drag goes back to the whole period
          if (dragFrom.current === dayAt(event)) onRange(null);
          dragFrom.current = null;
        }}
        onPointerCancel={() => (dragFrom.current = null)}
        onPointerLeave={() => setHovered(null)}
        onBlur={() => {
          dragFrom.current = null;
          setHovered(null);
        }}
        onKeyDown={onKeyDown}
      >
        <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} class="block" aria-hidden="true">
          {range && <rect x={x(range.from)} y={PADDING.top} width={x(range.to) - x(range.from)} height={plotHeight} class="fill-ink/10" />}
          {steps.map((value) => (
            <g key={value}>
              <line x1={PADDING.left} x2={PADDING.left + plotWidth} y1={y(value)} y2={y(value)} class="stroke-line" />
              <text x={width} y={y(value) + 4} text-anchor="end" class="fill-ink-subtle text-xs tabular-nums">
                {shortMoney(value, steps[1] - steps[0] || 1)}
              </text>
            </g>
          ))}
          {gap && <path d={gap.above} class="fill-up/20" />}
          {gap && <path d={gap.below} class="fill-down/25" />}
          {yardstick.length > 0 && <path d={path(yardstick)} fill="none" class="stroke-ink-muted" stroke-width="1.25" stroke-dasharray="3 4" />}
          <path d={path(values)} fill="none" class="stroke-ink" stroke-width="2" stroke-linejoin="round" />
          {deposits.map((amount, i) => i > 0 && amount > 0 && <path key={i} d={`M${x(i)},${PADDING.top + plotHeight - 7}l3.5,7h-7Z`} class="fill-ink-subtle" />)}
          {hovered !== null && (
            <g>
              <line x1={x(shown)} x2={x(shown)} y1={PADDING.top} y2={PADDING.top + plotHeight} class="stroke-ink-faint" />
              <circle cx={x(shown)} cy={y(values[shown])} r="4" class="fill-canvas stroke-ink" stroke-width="2" />
            </g>
          )}
          {labels.map(({ i, text }) => (
            <text key={i} x={x(i)} y={height - 5} text-anchor={dates.length >= 40 ? "middle" : i === 0 ? "start" : "end"} class="fill-ink-subtle text-xs">
              {text}
            </text>
          ))}
        </svg>
      </div>
      <div class="mt-1 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-ink-subtle">
        {range ? (
          <button type="button" onClick={() => onRange(null)} class="underline decoration-ink-faint underline-offset-[3px] hover:text-ink">
            Back to the whole period
          </button>
        ) : (
          <span>Drag across the chart to explain any stretch of it.</span>
        )}
        <button type="button" onClick={onShare} class="underline decoration-ink-faint underline-offset-[3px] hover:text-ink">
          Share without amounts
        </button>
      </div>
    </figure>
  );
}
