// A thousand people who picked blindly, one dot each, and where this portfolio lands among them.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { formatMoney } from "../format";
import type { PortfolioMoves } from "../portfolio";
import { playRandomPickers, type PickersResult } from "../randomPickers";
import { store } from "../state";
import { dayLabel } from "./PortfolioChart";
import { btn, size } from "./ui";

const signed = (amount: number) => `${amount >= 0 ? "+" : "−"}${formatMoney(Math.abs(amount)).replace(/\.\d\d$/, "")}`;

/** Stacks each dot on the ones that landed in the same place. */
function stack(others: number[], low: number, high: number, columns: number) {
  const heights = new Array<number>(columns).fill(0);
  return others.map((gain) => {
    const column = Math.max(0, Math.min(columns - 1, Math.floor(((gain - low) / (high - low || 1)) * columns)));
    return { gain, column, row: heights[column]++ };
  });
}

function Dots({ result }: { result: PickersResult }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
    observer.observe(boxRef.current!);
    return () => observer.disconnect();
  }, []);
  const { yours, others } = result;
  // A few runaway winners would squash everyone else, so the outermost 1% sit at the edges
  const low = Math.min(yours, others[Math.floor(others.length * 0.01)]);
  const high = Math.max(yours, others[Math.ceil(others.length * 0.99) - 1]);
  const columns = Math.floor(width / 9);
  const dots = stack(others, low, high, columns);
  const step = width / columns;
  const tallest = Math.max(...dots.map((dot) => dot.row)) + 1;
  const rowHeight = Math.min(step, 200 / tallest);
  const radius = Math.min(step, rowHeight) * 0.38;
  const height = tallest * rowHeight + 34;
  const base = height - 20;
  const at = Math.max(radius, Math.min(width - radius, ((yours - low) / (high - low || 1)) * width));
  const zero = low < 0 && high > 0 ? (-low / (high - low)) * width : null;
  return (
    <div ref={boxRef}>
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} class="block" aria-hidden="true">
        {dots.map((dot, i) => (
          <circle key={i} cx={(dot.column + 0.5) * step} cy={base - (dot.row + 0.5) * rowHeight} r={radius} class={dot.gain < yours ? "fill-ink-soft" : "fill-ink-faint"} />
        ))}
        <line x1={at} x2={at} y1={14} y2={base} class="stroke-company" stroke-width="2" />
        <text x={at} y={10} text-anchor={at < 60 ? "start" : at > width - 60 ? "end" : "middle"} class="fill-ink text-xs font-semibold tabular-nums">
          You {signed(yours)}
        </text>
        <text x="0" y={height - 5} class="fill-ink-subtle text-2xs tabular-nums">{signed(low)}{others[0] < low && " or less"}</text>
        <text x={width} y={height - 5} text-anchor="end" class="fill-ink-subtle text-2xs tabular-nums">{signed(high)}{others[others.length - 1] > high && " or more"}</text>
        {zero !== null && zero > 110 && zero < width - 110 && (
          <text x={zero} y={height - 5} text-anchor="middle" class="fill-ink-subtle text-2xs">$0</text>
        )}
      </svg>
    </div>
  );
}

/** One company against each of the others like it. */
function Ranking({ name, yours, ranked }: { name: string; yours: number; ranked: { symbol: string; gain: number }[] }) {
  const rows = [...ranked.map((row) => ({ ...row, isYours: false })), { symbol: name, gain: yours, isYours: true }].sort((a, b) => b.gain - a.gain);
  const low = Math.min(0, ...rows.map((row) => row.gain));
  const span = Math.max(0, ...rows.map((row) => row.gain)) - low || 1;
  return (
    <ol class="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1.5 text-sm">
      {rows.map(({ symbol, gain, isYours }) => (
        <li key={symbol} class="contents">
          <span class={isYours ? "font-semibold text-ink" : "text-ink-muted"}>{symbol}</span>
          <span class="relative h-3" aria-hidden="true">
            <span class="absolute inset-y-[-4px] w-px bg-line-strong" style={{ left: `${(-low / span) * 100}%` }} />
            <span
              class={`absolute inset-y-0 min-w-px rounded-[2px] ${isYours ? "bg-company" : "bg-ink-faint"}`}
              style={{ left: `${((Math.min(0, gain) - low) / span) * 100}%`, width: `${(Math.abs(gain) / span) * 100}%` }}
            />
          </span>
          <span class={`text-right tabular-nums ${gain >= 0 ? "text-up" : "text-down"}`}>{signed(gain)}</span>
        </li>
      ))}
    </ol>
  );
}

/** `children` says how likely the result is to be luck. */
export function RandomPickers({ moves, children }: { moves: PortfolioMoves; children?: ComponentChildren }) {
  const [played, setPlayed] = useState<{ trades: PortfolioMoves["trades"]; result: PickersResult | "failed" | "loading" } | null>(null);
  const result = played?.trades === moves.trades ? played.result : null;
  const sectionRef = useRef<HTMLElement>(null);
  const hasCompanies = moves.holdings.some((holding) => holding.isCompany);

  const play = async () => {
    const { trades, holdings, range } = moves;
    setPlayed({ trades, result: "loading" });
    const found = await playRandomPickers(holdings, trades, store.currency.value, store.rates.value, range).catch(() => null);
    // The portfolio can change while this loads
    setPlayed((current) => (current?.trades === trades ? { trades, result: found ?? "failed" } : current));
  };

  // The sample shows itself off; anyone's own trades wait to be asked
  const plays = store.isSample.value && hasCompanies && result === null;
  useEffect(() => {
    if (!plays) return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && void play());
    observer.observe(sectionRef.current!);
    return () => observer.disconnect();
  }, [plays, moves.trades]);
  if (!hasCompanies) return null;

  const beaten = result && typeof result === "object" ? result.others.filter((gain) => gain < result.yours).length : 0;
  return (
    <section ref={sectionRef} aria-labelledby="pickers-heading" class="mt-8">
      <h3 id="pickers-heading" class="text-sm font-semibold text-ink">
        Skill or luck?
      </h3>
      {result && typeof result === "object" ? (
        <>
          <p class="mt-1 mb-4 max-w-prose text-sm leading-relaxed text-ink-muted" aria-live="polite">
            <strong class="font-semibold text-ink">
              {result.ranked
                ? `${moves.holdings.find((holding) => holding.isCompany && !result.leftOut.includes(holding.stock.symbol))!.stock.symbol} did better than ${beaten} of ${result.others.length} others like it.`
                : `Your companies did better than ${beaten.toLocaleString("en-US")} of ${result.others.length.toLocaleString("en-US")}.`}
            </strong>{" "}
            {result.ranked
              ? "This is what the same money would have made in each, bought and sold on the same days."
              : `Each dot put the same money in the same sectors on the same days, but ${result.isEveryWay ? "with other companies. This is every way to pick them" : "picked the companies at random"}. These are whole gains since ${dayLabel(moves.dates[0])}, with the market’s part in and dividends put back into the stock.`}
          </p>
          {result.ranked ? (
            <Ranking name={moves.holdings.find((holding) => holding.isCompany && !result.leftOut.includes(holding.stock.symbol))!.stock.symbol} yours={result.yours} ranked={result.ranked} />
          ) : (
            <Dots result={result} />
          )}
          <p class="mt-2 max-w-prose text-xs leading-relaxed text-ink-subtle">
            {result.ranked ? "These are" : `They pick from ${result.companies}`} well-known companies of today, which have done better than most, so this is a tough crowd.
            {result.leftOut.length > 0 && ` ${result.leftOut.join(", ")} ${result.leftOut.length === 1 ? "is" : "are"} left out, with too few others to compare with.`}
          </p>
        </>
      ) : (
        <>
          <p class="mt-1 max-w-prose text-sm leading-relaxed text-ink-muted">
            {result === "failed"
              ? "Too few prices arrived to compare with."
              : "Put your picks beside 1,000 people who put the same money in the same sectors on the same days, but picked the companies at random."}
          </p>
          <button type="button" disabled={result === "loading"} onClick={() => void play()} class={`${btn.secondary} ${size.sm} mt-3`}>
            {result === "loading" ? "Picking blindly…" : result === "failed" ? "Try again" : "Find out"}
          </button>
        </>
      )}
      {children}
    </section>
  );
}
