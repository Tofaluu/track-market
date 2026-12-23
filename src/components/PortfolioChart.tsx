// The account's value over time against the same money in one fund.
import { useEffect, useRef, useState } from "preact/hooks";

type PortfolioChartProps = {
  dates: string[];
  values: number[];
  yardstick: number[];
  yardstickName: string;
  money: (amount: number) => string;
};

const HEIGHT = 200;
const PADDING = { top: 12, right: 64, bottom: 24, left: 2 };

/** Leaves the year out when it's this one. */
export const dayLabel = (date: string, withYear = date.slice(0, 4) !== String(new Date().getFullYear())) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: withYear ? "numeric" : undefined, timeZone: "UTC" });

export function PortfolioChart({ dates, values, yardstick, yardstickName, money }: PortfolioChartProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hovered, setHovered] = useState<number | null>(null);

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
  const move = (index: number) => setHovered(Math.max(0, Math.min(dates.length - 1, index)));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") move(shown - 1);
    else if (event.key === "ArrowRight") move(shown + 1);
    else if (event.key === "Escape") setHovered(null);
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
      </figcaption>
      <div
        ref={boxRef}
        tabIndex={0}
        role="group"
        aria-label="Account value over time. Use the arrow keys to read each day."
        class="mt-2 cursor-crosshair"
        style={{ touchAction: "pan-y" }}
        onPointerMove={(event) => move(Math.round(((event.clientX - boxRef.current!.getBoundingClientRect().left - PADDING.left) / plotWidth) * (dates.length - 1)))}
        onPointerLeave={() => setHovered(null)}
        onBlur={() => setHovered(null)}
        onKeyDown={onKeyDown}
      >
        <svg width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} class="block" aria-hidden="true">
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
    </figure>
  );
}
