// The account's value over time against the same money in one fund.
import { useEffect, useRef, useState } from "preact/hooks";

type PortfolioChartProps = {
  dates: string[];
  values: number[];
  yardstick: number[];
  yardstickName: string;
  /** Money put in on each day */
  deposits: number[];
  money: (amount: number) => string;
  /** The stretch being explained, as places in `dates` */
  range: { from: number; to: number } | null;
  onRange: (range: { from: number; to: number } | null) => void;
};

const HEIGHT = 200;
const PADDING = { top: 12, right: 64, bottom: 24, left: 2 };

/** Leaves the year out when it's this one. */
export const dayLabel = (date: string, withYear = date.slice(0, 4) !== String(new Date().getFullYear())) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: withYear ? "numeric" : undefined, timeZone: "UTC" });

export function PortfolioChart({ dates, values, yardstick, yardstickName, deposits, money, range, onRange }: PortfolioChartProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hovered, setHovered] = useState<number | null>(null);
  const dragFrom = useRef<number | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.floor(entry.contentRect.width))));
    observer.observe(boxRef.current!);
    return () => observer.disconnect();
  }, []);

  const all = [...values, ...yardstick];
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const room = (high - low) * 0.08 || 1;
  const plotWidth = width - PADDING.left - PADDING.right;
  const plotHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const x = (i: number) => PADDING.left + (i / Math.max(1, dates.length - 1)) * plotWidth;
  const y = (value: number) => PADDING.top + ((high + room - value) / (high - low + 2 * room)) * plotHeight;
  const path = (series: number[]) => series.map((value, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join("");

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
      <figcaption class="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-muted" aria-live="polite">
        <span class="tabular-nums text-ink-subtle">{dayLabel(dates[shown], true)}</span>
        <span class="flex items-center gap-2">
          <svg class="h-2 w-4" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" class="stroke-ink" stroke-width="2" /></svg>
          Yours <strong class="font-medium tabular-nums text-ink">{money(values[shown])}</strong>
        </span>
        {yardstick.length > 0 && (
          <span class="flex items-center gap-2">
            <svg class="h-2 w-4" aria-hidden="true"><line x1="0" y1="4" x2="16" y2="4" class="stroke-ink-muted" stroke-width="1.5" stroke-dasharray="3 3" /></svg>
            Same money in {yardstickName} <strong class="font-medium tabular-nums text-ink">{money(yardstick[shown])}</strong>
          </span>
        )}
        {deposits.some((amount, i) => i > 0 && amount > 0) && (
          <span class="flex items-center gap-2">
            <svg class="h-2 w-2" aria-hidden="true"><path d="M4 0 8 8H0Z" class="fill-ink-subtle" /></svg>
            Money added {hovered !== null && shown > 0 && deposits[shown] > 0 && <strong class="font-medium tabular-nums text-ink">{money(deposits[shown])}</strong>}
          </span>
        )}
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
        <svg width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} class="block" aria-hidden="true">
          {range && <rect x={x(range.from)} y={PADDING.top} width={x(range.to) - x(range.from)} height={plotHeight} class="fill-ink/10" />}
          {[0, 0.5, 1].map((step) => {
            const value = low + (high - low) * step;
            return (
              <g key={step}>
                <line x1={PADDING.left} x2={PADDING.left + plotWidth} y1={y(value)} y2={y(value)} class="stroke-line" />
                <text x={width - PADDING.right + 8} y={y(value) + 4} class="fill-ink-subtle text-2xs tabular-nums">
                  {money(value).replace(/\.\d\d$/, "")}
                </text>
              </g>
            );
          })}
          {yardstick.length > 0 && <path d={path(yardstick)} fill="none" class="stroke-ink-muted" stroke-width="1.25" stroke-dasharray="3 4" />}
          <path d={path(values)} fill="none" class="stroke-ink" stroke-width="1.75" stroke-linejoin="round" />
          {deposits.map((amount, i) => i > 0 && amount > 0 && <path key={i} d={`M${x(i)},${PADDING.top + plotHeight - 7}l3.5,7h-7Z`} class="fill-ink-subtle" />)}
          {hovered !== null && (
            <g>
              <line x1={x(shown)} x2={x(shown)} y1={PADDING.top} y2={PADDING.top + plotHeight} class="stroke-ink-faint" />
              <circle cx={x(shown)} cy={y(values[shown])} r="4" class="fill-canvas stroke-ink" stroke-width="2" />
            </g>
          )}
          <text x={PADDING.left} y={HEIGHT - 6} class="fill-ink-subtle text-2xs">{dayLabel(dates[0])}</text>
          <text x={PADDING.left + plotWidth} y={HEIGHT - 6} text-anchor="end" class="fill-ink-subtle text-2xs">{dayLabel(dates[dates.length - 1])}</text>
        </svg>
      </div>
      <p class="mt-1 text-xs text-ink-subtle">
        {range ? (
          <button type="button" onClick={() => onRange(null)} class="underline decoration-ink-faint underline-offset-[3px] hover:text-ink">
            Back to the whole period
          </button>
        ) : (
          "Drag across the chart to explain any stretch of it."
        )}
      </p>
    </figure>
  );
}
