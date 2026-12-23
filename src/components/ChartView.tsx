// Price chart: explains the stretch on screen, or any part of it that's selected.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { isBroadFund, isFund } from "../benchmarks";
import { companyName, formatPercentChange, formatPrice, formatSignedChange, formatVolume } from "../format";
import { fitOf, addUp, growthOf, standoutDays, type DaySplit } from "../attribution";
import { fetchPriceChart, formatYahooSymbol, tradingDay, type ChartPoint, type PriceChart, type Timeframe } from "../services/yahooFinance";
import { linkTo, store } from "../state";
import type { Stock } from "../stocks";
import { btn, label, segment, segmented, size } from "./ui";
import { movePrompt, stockPrompt } from "../services/gemini";
import { AskGemini, type Suggestion } from "./AskGemini";
import { Headlines } from "./Headlines";
import { useMoveSplit } from "./useMoveSplit";
import { usePriceTick } from "./usePriceTick";
import { stepsBetween } from "./PortfolioChart";
import { MoveHeadline, MoveParts } from "./WhyItMoved";

const TIMEFRAMES: { value: Timeframe; long: string; when: string }[] = [
  { value: "1D", long: "today", when: "today" },
  { value: "5D", long: "the past 5 days", when: "over the past 5 days" },
  { value: "1M", long: "the past month", when: "over the past month" },
  { value: "6M", long: "the past 6 months", when: "over the past 6 months" },
  { value: "1Y", long: "the past year", when: "over the past year" },
  { value: "5Y", long: "the past 5 years", when: "over the past 5 years" },
  { value: "All", long: "all its history", when: "in all" },
];

/** Timeframes whose points are whole days, so any stretch of them can be explained */
const EXPLAINABLE: Timeframe[] = ["1M", "6M", "1Y", "5Y"];
/** Past this many trading days there's too much news to ask about at once */
const ASKABLE_DAYS = 65;
const DRAG_START_PX = 6;

/** Point indexes on the chart; the same number twice is a single point. */
type Selection = { from: number; to: number };

const dayOf = (point: ChartPoint) => tradingDay(point.timestamp);
const shortDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Google News for a company around a stretch of days. */
function newsLink(company: string, from: string, to: string): string {
  const shift = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
  const query = `"${company}" stock after:${shift(from, -2)} before:${shift(to, 2)}`;
  return `https://news.google.com/search?q=${encodeURIComponent(query)}`;
}

const PADDING = { top: 20, right: 72, bottom: 32, left: 12 };

type ChartViewProps = {
  stock: Stock;
};

export function ChartView({ stock }: ChartViewProps) {
  const timeframe = store.timeframe.value;
  const [chartData, setChartData] = useState<PriceChart | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [picked, setSelection] = useState<Selection | null>(null);
  const dragRef = useRef<{ index: number; x: number } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dimensions, setDimensions] = useState({ width: 700, height: 380 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 50 && rect.height > 50) {
        setDimensions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Which stock and timeframe the chart data belongs to. Until the new data lands the chart shows its loading
  // state, so the old series never renders for a frame under the new timeframe's scale.
  const chartKey = `${stock.symbol}:${timeframe}`;
  const [loadedFor, setLoadedFor] = useState("");
  const requestRef = useRef(0);
  const isStale = loadedFor !== chartKey;
  // A selection points into the chart it was made on, never the next one
  const selection = isStale ? null : picked;

  const loadChartData = async (tf: Timeframe) => {
    const request = ++requestRef.current;
    setIsLoading(true);
    setHasError(false);
    setHoveredIndex(null);
    setSelection(null);
    const result = await fetchPriceChart(stock.symbol, tf, stock.sector, stock.currency);
    // A newer stock or timeframe was picked while this one loaded
    if (request !== requestRef.current) return;
    if (result && result.points.length > 0) {
      setChartData(result);
    } else {
      setHasError(true);
    }
    setLoadedFor(`${stock.symbol}:${tf}`);
    setIsLoading(false);
  };

  useEffect(() => {
    loadChartData(timeframe);
  }, [stock.symbol, timeframe]);

  // Keep the 1D line's last point in step with live quotes from the sync scheduler
  useEffect(() => {
    if (timeframe !== "1D" || isStale || !chartData || chartData.points.length === 0 || stock.synced === false) return;
    const lastPoint = chartData.points[chartData.points.length - 1];
    if (!lastPoint || lastPoint.price === stock.price) return;
    const now = new Date();
    const points = [...chartData.points];
    points[points.length - 1] = {
      ...lastPoint,
      price: stock.price,
      timeStr: now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }),
      dateStr: now.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }),
    };
    setChartData({ ...chartData, currentPrice: stock.price, points });
  }, [stock.price, timeframe]);

  const points = isStale ? [] : chartData?.points || [];
  const baselinePrice = chartData?.startingClose ?? stock.price;

  // A shared link names a stretch of days: find a timeframe that holds it, then select it
  const linked = store.linkedRange.value;
  useEffect(() => {
    if (!linked) return;
    const age = (Date.now() - Date.parse(linked.from)) / 86_400_000;
    const needed: Timeframe = age < 28 ? "1M" : age < 178 ? "6M" : age < 362 ? "1Y" : "5Y";
    if (age > 5 * 365) {
      store.linkedRange.value = null;
      store.showToast("That link is from more than five years ago, which is as far back as the charts go.");
    } else if (timeframe !== needed) {
      store.timeframe.value = needed;
    } else if (points.length > 0) {
      const at = (date: string) => points.reduce((found, point, i) => (dayOf(point) <= date ? i : found), 0);
      if (at(linked.from) < at(linked.to)) setSelection({ from: at(linked.from), to: at(linked.to) });
      else store.showToast("There are no prices for the days in that link.");
      store.linkedRange.value = null;
    }
  }, [linked, timeframe, loadedFor, stock.symbol]);

  // How the stretch on screen, or the part of it that's selected, splits into market, sector and company
  const split = useMoveSplit(stock, timeframe === "5Y" ? "10y" : "2y");
  const canExplain = EXPLAINABLE.includes(timeframe);
  const daysBetween = (first: number, last: number): DaySplit[] => {
    if (split.status !== "ready" || !points[first]) return [];
    const start = dayOf(points[first]);
    const end = points[last + 1] && dayOf(points[last + 1]);
    return split.days.filter((day) => day.date >= start && (!end || day.date < end));
  };
  const shownDays = useMemo(
    // Daily prices don't reach back to the start of an old company, so "All" shows the price alone
    () => (timeframe === "All" ? [] : timeframe === "1D" && split.status === "ready" ? split.days.slice(-1) : daysBetween(canExplain ? 1 : 0, points.length - 1)),
    [split, points, timeframe],
  );
  const explainedDays = useMemo(() => {
    if (!selection || timeframe === "1D" || timeframe === "All" || points.length === 0) return shownDays;
    if (timeframe === "5D") return split.status === "ready" ? split.days.filter((day) => day.date === dayOf(points[selection.to])) : [];
    return selection.from === selection.to ? daysBetween(selection.from, selection.to) : daysBetween(selection.from + 1, selection.to);
  }, [selection, shownDays]);

  // Where the price would be if only the market and its sector had moved it
  const expected = useMemo(() => {
    if (!canExplain || shownDays.length === 0) return [];
    const growth = growthOf(shownDays, "market", "sector");
    let next = 0;
    return points.map((_, i) => {
      const end = points[i + 1] && dayOf(points[i + 1]);
      while (next < growth.length && (!end || shownDays[next].date < end)) next++;
      return baselinePrice * (growth[next - 1] ?? 1);
    });
  }, [shownDays, points, baselinePrice, canExplain]);
  const standouts = useMemo(
    () =>
      canExplain
        ? standoutDays(shownDays).map((day) => ({ day, index: points.reduce((found, point, i) => (dayOf(point) <= day.date ? i : found), 0) }))
        : [],
    [shownDays, points, canExplain],
  );

  // Until the first live quote arrives, the chart's own data is the most accurate price.
  const live =
    stock.synced === false
      ? chartData
        ? {
            price: chartData.currentPrice,
            change: Number((chartData.currentPrice - chartData.startingClose).toFixed(2)),
            percentChange:
              chartData.startingClose > 0
                ? Number((((chartData.currentPrice - chartData.startingClose) / chartData.startingClose) * 100).toFixed(2))
                : 0,
          }
        : null
      : { price: stock.price, change: stock.change, percentChange: stock.percentChange };

  const isRange = selection !== null && selection.from !== selection.to;
  const selectedPoint = selection && points[selection.to];
  const firstPrice = isRange ? points[selection.from].price : baselinePrice;
  const from = (start: number, price: number) => ({ change: price - start, percentChange: start > 0 ? ((price - start) / start) * 100 : 0 });

  // The header follows the live quote unless the user picked a point or a stretch of the chart
  const displayPrice = selectedPoint ? selectedPoint.price : live?.price;
  const { change: displayChange, percentChange: displayPercentChange } = selectedPoint
    ? from(firstPrice, selectedPoint.price)
    : timeframe !== "1D" && chartData && !isStale && live
      ? from(baselinePrice, live.price)
      : { change: live?.change ?? 0, percentChange: live?.percentChange ?? 0 };
  const isPositive = displayChange >= 0;
  const tick = usePriceTick(stock.synced === false ? null : stock.price, stock.symbol);

  const plotWidth = Math.max(dimensions.width - PADDING.left - PADDING.right, 50);
  const plotHeight = Math.max(dimensions.height - PADDING.top - PADDING.bottom, 50);

  const { minPrice, maxPrice, scaleX, scaleY, pathD, areaD, yTicks, xLabels } = useMemo(() => {
    if (points.length === 0) {
      return {
        minPrice: 0,
        maxPrice: 0,
        scaleX: (_i: number) => 0,
        scaleY: (_p: number) => 0,
        pathD: "",
        areaD: "",
        yTicks: [] as { price: number; y: number }[],
        xLabels: [] as { text: string; x: number }[],
      };
    }

    let min = Infinity;
    let max = -Infinity;
    for (const pt of points) {
      if (pt.price < min) min = pt.price;
      if (pt.price > max) max = pt.price;
    }
    const [lowest, highest] = [min, max];
    // Every change is measured from this price, so it has to be on the chart
    if (chartData?.startingClose) {
      min = Math.min(min, chartData.startingClose);
      max = Math.max(max, chartData.startingClose);
    }
    for (const price of expected) {
      min = Math.min(min, price);
      max = Math.max(max, price);
    }

    const diff = max - min;
    const buffer = diff > 0 ? diff * 0.08 : min * 0.02 || 1;
    const effectiveMin = Math.max(0, min - buffer);
    const effectiveRange = max + buffer - effectiveMin || 1;

    const sx = (index: number) =>
      points.length <= 1 ? PADDING.left : PADDING.left + (index / (points.length - 1)) * plotWidth;
    const sy = (price: number) => PADDING.top + plotHeight - ((price - effectiveMin) / effectiveRange) * plotHeight;

    let d = "";
    for (let i = 0; i < points.length; i++) {
      d += `${i === 0 ? "M" : " L"} ${sx(i).toFixed(1)},${sy(points[i].price).toFixed(1)}`;
    }
    const bottom = (PADDING.top + plotHeight).toFixed(1);
    const area = `${d} L ${(PADDING.left + plotWidth).toFixed(1)},${bottom} L ${PADDING.left.toFixed(1)},${bottom} Z`;

    const ticks = stepsBetween(effectiveMin, effectiveMin + effectiveRange).map((price) => ({ price, y: sy(price) }));

    const labels: { text: string; x: number }[] = [];
    // Fewer time labels on narrow charts so they never collide
    const xTickCount = Math.min(points.length, plotWidth < 480 ? 3 : 5);
    for (let i = 0; i < xTickCount; i++) {
      const idx = Math.floor((i / (xTickCount - 1 || 1)) * (points.length - 1));
      const pt = points[idx];
      if (pt) labels.push({ text: timeframe === "1D" ? pt.timeStr : pt.dateStr, x: sx(idx) });
    }

    return { minPrice: lowest, maxPrice: highest, scaleX: sx, scaleY: sy, pathD: d, areaD: area, yTicks: ticks, xLabels: labels };
  }, [points, expected, timeframe, chartData?.startingClose, plotWidth, plotHeight]);

  const indexAtClientX = (clientX: number) => {
    const rect = containerRef.current!.getBoundingClientRect();
    const clamped = Math.max(PADDING.left, Math.min(PADDING.left + plotWidth, clientX - rect.left));
    return Math.round(((clamped - PADDING.left) / plotWidth) * (points.length - 1));
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!containerRef.current || points.length === 0 || e.button !== 0) return;
    if (canExplain) dragRef.current = { index: indexAtClientX(e.clientX), x: e.clientX };
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!containerRef.current || points.length === 0) return;
    const index = indexAtClientX(e.clientX);
    const drag = dragRef.current;
    if (drag && Math.abs(e.clientX - drag.x) >= DRAG_START_PX && index !== drag.index) {
      setHoveredIndex(null);
      setSelection({ from: Math.min(drag.index, index), to: Math.max(drag.index, index) });
      return;
    }
    setHoveredIndex(index);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!containerRef.current || points.length === 0) return;
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag && Math.abs(e.clientX - drag.x) >= DRAG_START_PX) return;
    const index = indexAtClientX(e.clientX);
    setSelection({ from: index, to: index });
    if (e.pointerType !== "mouse") setHoveredIndex(null);
  };

  // Arrow keys scrub the chart, Enter picks the point, Shift+Enter picks everything back to it, Escape returns to live.
  const onKeyDown = (e: KeyboardEvent) => {
    if (points.length === 0) return;
    const current = hoveredIndex ?? points.length - 1;
    const step = e.shiftKey ? Math.max(1, Math.round(points.length / 10)) : 1;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = Math.max(0, current - step);
    else if (e.key === "ArrowRight") next = Math.min(points.length - 1, current + step);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = points.length - 1;
    else if (e.key === "Enter" && hoveredIndex !== null) {
      setSelection(
        e.shiftKey && selection && canExplain
          ? { from: Math.min(selection.from, hoveredIndex), to: Math.max(selection.from, hoveredIndex) }
          : { from: hoveredIndex, to: hoveredIndex },
      );
      e.preventDefault();
      return;
    } else if (e.key === "Escape") {
      setHoveredIndex(null);
      setSelection(null);
      return;
    }
    if (next !== null) {
      setHoveredIndex(next);
      e.preventDefault();
    }
  };

  const hoveredPoint = hoveredIndex !== null ? points[hoveredIndex] ?? null : null;
  const hovered = hoveredPoint && hoveredIndex !== null ? { x: scaleX(hoveredIndex), y: scaleY(hoveredPoint.price) } : null;
  const selected = selection && selectedPoint ? { x: scaleX(selection.to), y: scaleY(selectedPoint.price) } : null;
  const prevCloseY = chartData?.startingClose ? scaleY(chartData.startingClose) : null;

  // Picking a stretch changes the numbers above, not the line's own direction
  const isUp = (points[points.length - 1]?.price ?? 0) >= baselinePrice;
  const lineClass = isUp ? "stroke-up" : "stroke-down";
  const gradientId = `chart-fill-${stock.symbol}`;
  const currency = stock.currency || "USD";
  const { long: timeframeLong, when: timeframeWhen } = TIMEFRAMES.find((t) => t.value === timeframe)!;
  const lastDay = explainedDays[explainedDays.length - 1]?.date;
  const isToday = lastDay === tradingDay(Date.now() / 1000);
  // A company needs a year of trading behind it before a day can be split, so a new one's split can start partway along
  const isPartial = canExplain && !selection && explainedDays.length > 0 && explainedDays[0].from > dayOf(points[0]);
  const when = isRange
    ? `from ${shortDate(dayOf(points[selection.from]))} to ${shortDate(dayOf(points[selection.to]))}`
    : lastDay && ((selection && timeframe !== "1D") || (timeframe === "1D" && !isToday))
      ? `on ${shortDate(lastDay)}`
      : isPartial
        ? `since ${shortDate(explainedDays[0].from)}`
        : timeframeWhen;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(linkTo(stock.symbol, { from: explainedDays[0].from, to: lastDay }));
      store.showToast("Link copied. It opens on this explanation.");
    } catch {
      store.showToast("The link couldn’t be copied.");
    }
  };
  const changeFor = (price: number) => ({
    abs: price - baselinePrice,
    pct: baselinePrice > 0 ? ((price - baselinePrice) / baselinePrice) * 100 : 0,
  });

  const move = split.status === "ready" && explainedDays.length > 0 ? { days: explainedDays, company: companyName(stock.name), benchmarks: split.benchmarks, when, fit: fitOf(split.days) } : null;
  // On a normal day the headlines about a company are only noise
  const isNewsworthy = split.status === "too-new" || explainedDays.some((day) => Math.abs(day.own) >= 2 * day.usual);

  const company = companyName(stock.name);
  const suggest = (label: string, question: string, example: string): Suggestion => ({ label, prompt: stockPrompt(company, stock.symbol, question), example: `${stock.symbol}/${example}` });
  const suggestions: Suggestion[] = [
    ...(move && explainedDays.length <= ASKABLE_DAYS
      ? [{ label: "What happened?", prompt: movePrompt({ symbol: stock.symbol, name: company, split: addUp(explainedDays), from: explainedDays[0].from, to: lastDay, benchmarks: move.benchmarks }) }]
      : []),
    ...(isFund(stock)
      ? [suggest("What’s in it?", "What does this fund hold, what does it cost each year, and what is it most exposed to?", "overview")]
      : [
          suggest("What does it do?", "What does the company sell, where does most of its money come from, and what keeps competitors away?", "overview"),
          suggest("What could go wrong?", "What are the biggest risks to the business right now, most serious first?", "risks"),
          suggest("What’s next?", "What has the company said it will do over the next few years, and what would have to go right?", "next"),
        ]),
  ];

  const summary =
    points.length > 1
      ? `${stock.symbol} over ${timeframeLong}: from ${formatPrice(baselinePrice)} to ${formatPrice(
          points[points.length - 1].price
        )} ${currency}, ranging ${formatPrice(minPrice)} to ${formatPrice(maxPrice)}. Use the arrow keys to read individual points.`
      : "";

  const stats: [string, string][] = [
    [timeframe === "1D" ? "Prev close" : "Started at", chartData?.startingClose ? formatPrice(baselinePrice) : "—"],
    [
      "Day range",
      chartData?.dayLow && chartData?.dayHigh ? `${formatPrice(chartData.dayLow)} – ${formatPrice(chartData.dayHigh)}` : "—",
    ],
    [
      "52-week range",
      chartData?.fiftyTwoWeekLow && chartData?.fiftyTwoWeekHigh
        ? `${formatPrice(chartData.fiftyTwoWeekLow)} – ${formatPrice(chartData.fiftyTwoWeekHigh)}`
        : "—",
    ],
    ["Volume", chartData?.volume ? formatVolume(chartData.volume) : "—"],
  ];

  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas px-4 py-5 sm:px-6">
      <header class="flex shrink-0 flex-wrap items-start justify-between gap-x-6 gap-y-4 pb-5">
        <div key={stock.symbol} class="enter-fade min-w-0">
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="text-3xl font-semibold tracking-[-0.02em] tabular-nums text-ink">
              {displayPrice === undefined ? (
                "—"
              ) : selectedPoint ? (
                formatPrice(displayPrice)
              ) : (
                <span {...tick}>{formatPrice(displayPrice)}</span>
              )}
            </span>
            {displayPrice !== undefined && (
              <span class={`text-sm font-medium tabular-nums ${isPositive ? "text-up" : "text-down"}`}>
                {formatSignedChange(displayChange)} ({formatPercentChange(displayPercentChange)})
                <span aria-hidden="true"> {isPositive ? "↑" : "↓"}</span>
              </span>
            )}
            <span class="text-xs text-ink-subtle">
              {isRange
                ? `${points[selection.from].dateStr} – ${points[selection.to].dateStr}`
                : selectedPoint
                  ? timeframe === "1D" || timeframe === "5D" ? `${selectedPoint.dateStr}, ${selectedPoint.timeStr}` : selectedPoint.dateStr
                  : timeframe !== "1D"
                    ? timeframeLong
                    : store.isMarketOpen.value
                      ? "Live"
                      : "At close"}
            </span>
            {selection && (
              <button type="button" onClick={() => setSelection(null)} class={`${btn.ghost} ${size.sm} -my-1`}>
                Back to live
              </button>
            )}
          </div>
        </div>

          <div class={`${segmented} max-sm:w-full`} role="group" aria-label="Timeframe">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.value}
                type="button"
                aria-pressed={timeframe === tf.value}
                onClick={() => {
                  store.timeframe.value = tf.value;
                  setSelection(null);
                }}
                class={`${segment(timeframe === tf.value)} h-7 tabular-nums max-sm:flex-1`}
              >
                {tf.value}
              </button>
            ))}
          </div>
      </header>

      <div
        ref={containerRef}
        tabIndex={points.length > 0 ? 0 : -1}
        role="group"
        aria-roledescription="price chart"
        aria-label={`${stock.symbol} price chart, ${timeframeLong}`}
        aria-describedby={summary ? `chart-summary-${stock.symbol}` : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setHoveredIndex(null);
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          setHoveredIndex(null);
          dragRef.current = null;
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setHoveredIndex(null)}
        style={{ touchAction: "pan-y" }}
        class="relative flex h-60 shrink-0 sm:h-[clamp(240px,42vh,480px)] cursor-crosshair select-none items-center justify-center overflow-hidden rounded-lg border border-line"
      >
        {summary && (
          <p id={`chart-summary-${stock.symbol}`} class="sr-only">
            {summary}
          </p>
        )}
        {isLoading || isStale ? (
          <div class="absolute inset-0 p-6" aria-label={`Loading ${stock.symbol} chart`}>
            <div class="h-full w-full animate-pulse rounded bg-surface" />
          </div>
        ) : hasError || points.length === 0 ? (
          <div class="flex flex-col items-center gap-1.5 p-6 text-center" role="alert">
            <p class="text-sm font-medium text-ink-soft">Couldn’t load the {stock.symbol} chart.</p>
            <p class="text-xs text-ink-muted">Yahoo Finance didn’t respond. Check your connection, then retry.</p>
            <button type="button" onClick={() => loadChartData(timeframe)} class={`${btn.secondary} ${size.sm} mt-2`}>
              Retry
            </button>
          </div>
        ) : (
          <svg width="100%" height="100%" viewBox={`0 0 ${dimensions.width} ${dimensions.height}`} aria-hidden="true">
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" style={{ stopColor: `var(--color-${isUp ? "up" : "down"})`, stopOpacity: 0.16 }} />
                <stop offset="100%" style={{ stopColor: `var(--color-${isUp ? "up" : "down"})`, stopOpacity: 0 }} />
              </linearGradient>
            </defs>

            {yTicks.map((tick, i) => (
              <g key={i}>
                <line x1={PADDING.left} y1={tick.y} x2={PADDING.left + plotWidth} y2={tick.y} class="stroke-line" stroke-width="1" />
                <text x={PADDING.left + plotWidth + 10} y={tick.y + 4} class="fill-ink-subtle text-2xs tabular-nums">
                  {formatPrice(tick.price)}
                </text>
              </g>
            ))}

            {prevCloseY !== null && (
              <line
                x1={PADDING.left}
                y1={prevCloseY}
                x2={PADDING.left + plotWidth}
                y2={prevCloseY}
                class="stroke-ink-faint"
                stroke-dasharray="4 4"
                stroke-width="1"
              />
            )}

            {isRange && (
              <rect
                x={scaleX(selection.from)}
                y={PADDING.top}
                width={scaleX(selection.to) - scaleX(selection.from)}
                height={plotHeight}
                class="fill-ink/8"
              />
            )}

            {/* The gap between the price and what the market and sector explain is what the company did itself */}
            {expected.length > 1 && (
              <path
                d={`${pathD} ${expected.map((price, i) => `L${scaleX(i).toFixed(1)},${scaleY(price).toFixed(1)}`).reverse().join(" ")} Z`}
                class="enter-fade fill-company/12"
              />
            )}
            {expected.length > 1 && (
              <path
                d={expected.map((price, i) => `${i === 0 ? "M" : "L"}${scaleX(i).toFixed(1)},${scaleY(price).toFixed(1)}`).join(" ")}
                fill="none"
                class="enter-fade stroke-market"
                stroke-width="1.5"
                stroke-dasharray="3 4"
              />
            )}

            {/* The line draws in once per load; live quotes then move its end without redrawing it */}
            {expected.length <= 1 && <path d={areaD} fill={`url(#${gradientId})`} class="chart-area" />}
            <path
              d={pathD}
              pathLength={1}
              fill="none"
              class={`chart-line ${lineClass}`}
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            {xLabels.map((lbl, i) => (
              <text
                key={i}
                x={lbl.x}
                y={dimensions.height - 11}
                text-anchor={i === 0 ? "start" : i === xLabels.length - 1 ? "end" : "middle"}
                class="fill-ink-subtle text-2xs tabular-nums"
              >
                {lbl.text}
              </text>
            ))}

            {standouts.map(({ day, index }) => (
              <circle key={day.date} cx={scaleX(index)} cy={scaleY(points[index].price)} r="4.5" class="enter-fade fill-canvas stroke-ink" stroke-width="1.75" />
            ))}

            {selected && !isRange && (
              <g>
                <line x1={selected.x} y1={PADDING.top} x2={selected.x} y2={PADDING.top + plotHeight} class="stroke-ink-soft" stroke-width="1" />
                <circle cx={selected.x} cy={selected.y} r="4" class="fill-ink" />
              </g>
            )}

            {hovered && hoveredPoint && (
              <g>
                <line x1={hovered.x} y1={PADDING.top} x2={hovered.x} y2={PADDING.top + plotHeight} class="stroke-ink-faint" stroke-width="1" />
                <circle
                  cx={hovered.x}
                  cy={hovered.y}
                  r="4"
                  class={`fill-canvas ${hoveredPoint.price >= baselinePrice ? "stroke-up" : "stroke-down"}`}
                  stroke-width="2"
                />
              </g>
            )}
          </svg>
        )}

        {hoveredPoint && hovered && (
          <div
            class="enter-fade pointer-events-none absolute z-20 rounded-md border border-line-strong bg-raised px-3 py-2 text-xs shadow-[0_8px_24px_-8px_rgb(0_0_0_/_0.6)]"
            style={{
              left: `${Math.min(Math.max(8, hovered.x - 72), dimensions.width - 168)}px`,
              top: `${Math.max(8, hovered.y - 92)}px`,
            }}
            aria-live="polite"
          >
            <div class="text-ink-subtle tabular-nums">
              {canExplain || timeframe === "5Y" || timeframe === "All" ? hoveredPoint.dateStr : `${hoveredPoint.dateStr}, ${hoveredPoint.timeStr}`}
            </div>
            <div class="mt-0.5 text-sm font-semibold tabular-nums text-ink">
              {formatPrice(hoveredPoint.price)} <span class="text-2xs font-normal text-ink-subtle">{currency}</span>
            </div>
            <div class={`tabular-nums ${changeFor(hoveredPoint.price).abs >= 0 ? "text-up" : "text-down"}`}>
              {formatSignedChange(changeFor(hoveredPoint.price).abs)} ({formatPercentChange(changeFor(hoveredPoint.price).pct)})
            </div>
            <div class="mt-1 text-2xs text-ink-subtle">
              {selection?.to === hoveredIndex ? "Selected" : canExplain ? "Click for this day, drag for a stretch" : "Click or Enter to pin"}
            </div>
          </div>
        )}
      </div>

      {expected.length > 1 && (
        <p class="mt-2.5 flex shrink-0 flex-wrap gap-x-5 gap-y-1 text-xs text-ink-subtle">
          <span class="flex items-center gap-2">
            <svg class="h-2 w-5" aria-hidden="true"><line x1="0" y1="4" x2="20" y2="4" class="stroke-market" stroke-width="1.5" stroke-dasharray="3 4" /></svg>
            The market{split.status === "ready" && split.benchmarks.sector ? " and sector" : ""}
          </span>
          <span class="flex items-center gap-2">
            <span class="h-2.5 w-5 rounded-[2px] bg-company/20" aria-hidden="true" />
            {companyName(stock.name)} itself
          </span>
          {standouts.length > 0 && (
            <span class="flex items-center gap-2">
              <svg class="h-2.5 w-2.5" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4" class="fill-canvas stroke-ink" stroke-width="1.5" /></svg>
              Its unusual days
            </span>
          )}
        </p>
      )}

      <dl class="mt-4 grid shrink-0 grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        {stats.map(([name, value]) => (
          <div key={name}>
            <dt class={label}>{name}</dt>
            <dd class="mt-0.5 text-sm font-medium tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Why it moved" class="mt-7 flex shrink-0 flex-col">
      {move && (
        <MoveHeadline
          move={move}
          dividends={split.status === "ready" ? split.dividends.reduce((sum, paid) => (paid.date > explainedDays[0].from && paid.date <= lastDay ? sum + paid.amount : sum), 0) / firstPrice : 0}
          newsLink={selection ? newsLink(companyName(stock.name), explainedDays[0].date, lastDay) : undefined}
          onCopyLink={timeframe === "5D" ? undefined : () => void copyLink()}
        />
      )}
      {split.status === "failed" && canExplain && <p class="shrink-0 pb-4 text-sm text-ink-muted">Some prices are missing, so this move can’t be split right now. Try again in a minute.</p>}
      {split.status === "fund" && isBroadFund(stock) && <p class="shrink-0 pb-4 text-sm text-ink-muted">This fund holds most of a stock market, so its moves are the market’s own.</p>}
      {split.status === "too-new" && canExplain && (
        <p class="shrink-0 pb-4 text-sm text-ink-muted">{companyName(stock.name)} hasn’t traded for a year yet, so its moves can’t be split.</p>
      )}
      {!selection && timeframe === "1D" && isNewsworthy && (
        <div class="shrink-0 pb-4 empty:hidden">
          <Headlines yahooSymbol={formatYahooSymbol(stock.symbol, stock.sector, stock.currency)} company={companyName(stock.name)} />
        </div>
      )}
      {move && <MoveParts move={move} />}
      </section>

      <AskGemini
        title={`Ask about ${companyName(stock.name)}`}
        scope={`${stock.symbol}/${explainedDays[0]?.from}/${lastDay}`}
        placeholder={`What does ${stock.symbol} make most of its money from?`}
        suggestions={suggestions}
        promptFor={(question) => stockPrompt(companyName(stock.name), stock.symbol, question)}
      >
        Sends the question and the company’s name to Google.
      </AskGemini>
      <p class="mt-3 shrink-0 text-xs text-ink-subtle">Quotes and charts from Yahoo Finance. Prices in {currency}.</p>
    </div>
  );
}
