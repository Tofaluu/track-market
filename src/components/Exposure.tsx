// What the portfolio's ups and downs come from, using today's holdings.
import { exposureOf } from "../exposure";
import { exposedHoldings, type PortfolioMoves } from "../portfolio";
import { causeColour } from "./Breakdown";
import { midSentence } from "../explainMove";

const percent = (share: number) => `${Math.round(share * 100)}%`;
const SHOWN = 5;

/** One stock is explained better on its own page. */
function exposureFor(holdings: PortfolioMoves["holdings"]) {
  const held = exposedHoldings(holdings);
  return held.length < 2 ? null : exposureOf(held);
}
export const hasExposure = (holdings: PortfolioMoves["holdings"]) => exposureFor(holdings) !== null;

export function Exposure({ holdings }: { holdings: PortfolioMoves["holdings"] }) {
  const exposure = exposureFor(holdings);
  if (!exposure) return null;
  const { sources, follows } = exposure;
  const shown = sources.filter((source) => source.share >= 0.01).slice(0, SHOWN);
  const top = shown[0];
  const topName = top.kind === "company" ? `${top.name} alone` : midSentence(top.name);
  const bet = sources.find((source) => source.kind !== "market");
  const widest = Math.max(...shown.map((source) => source.share));

  return (
    <section aria-labelledby="exposure-heading" class="mt-4">
      <h3 id="exposure-heading" class="text-sm font-semibold text-ink">
        What it rides on
      </h3>
      <p class="mt-1 max-w-prose text-sm leading-relaxed text-ink-muted">
        {percent(top.share)} of the daily swings in what you own come from {topName}
        {bet && top !== bet && bet.share >= 0.15 ? `, and ${percent(bet.share)} from ${bet.kind === "company" ? `${bet.name} alone` : midSentence(bet.name)}` : ""}. If the market fell 10%, your
        stocks would usually fall about {Math.max(0, Math.round(follows * 10))}%.
      </p>
      <dl class="mt-4 grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2.5 text-sm">
        {shown.map(({ name, kind, share }) => (
          <div key={`${kind}${name}`} class="contents">
            <dt class="text-ink-soft">{kind === "company" ? `${name} itself` : name}</dt>
            <dd class="h-6" aria-hidden="true">
              <span class={`block h-full rounded-[2px] ${causeColour[kind]}`} style={{ width: `${(share / widest) * 100}%` }} />
            </dd>
            <dd class="text-right font-medium tabular-nums text-ink">{percent(share)}</dd>
          </div>
        ))}
      </dl>
      {sources.some((source) => source.share <= -0.01) && (
        <p class="mt-3 text-xs text-ink-subtle">These can add up to more than 100%, because {sources.filter((source) => source.share <= -0.01).map((source) => (source.kind === "company" ? `${source.name} itself` : midSentence(source.name))).join(" and ")} usually moved the other way and took some off.</p>
      )}
    </section>
  );
}
