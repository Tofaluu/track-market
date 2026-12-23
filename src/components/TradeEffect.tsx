// What buying a stock would do to the bets a portfolio already makes.
import { useEffect, useState } from "preact/hooks";
import { midSentence } from "../explainMove";
import { exposureOf, likeness, type ExposedHolding } from "../exposure";
import { exposedHoldings, exposedStock, portfolioMoves } from "../portfolio";
import type { Stock } from "../stocks";

const percent = (share: number) => `${Math.round(Math.max(0, share) * 100)}%`;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

export function TradeEffect({ stock, amount }: { stock: Stock; amount: number }) {
  const [candidate, setCandidate] = useState<Omit<ExposedHolding, "worth"> | null>(null);
  const result = portfolioMoves.value;
  const owned = result && result !== "failed" ? exposedHoldings(result.holdings) : [];
  const others = owned.filter((holding) => holding.symbol !== stock.symbol);
  const isAlone = others.length === 0;
  useEffect(() => {
    if (isAlone) return;
    let isCurrent = true;
    exposedStock(stock).then((found) => isCurrent && setCandidate(found), () => {});
    return () => {
      isCurrent = false;
    };
  }, [stock.symbol, isAlone]);
  if (isAlone || !candidate || !(amount > 0)) return null;

  const before = exposureOf(owned);
  const ownedWorth = owned.find((holding) => holding.symbol === stock.symbol)?.worth ?? 0;
  const after = exposureOf([...others, { ...candidate, worth: ownedWorth + amount }]);
  const alike = likeness(candidate, others);
  if (!before || !after || alike === null) return null;

  const shareBefore = (name: string, kind: string) => before.sources.find((source) => source.name === name && source.kind === kind)?.share ?? 0;
  const [grown] = after.sources.map((source) => ({ ...source, from: shareBefore(source.name, source.kind) })).sort((a, b) => b.share - b.from - (a.share - a.from));
  const name = grown.kind === "company" ? `${grown.name} alone` : midSentence(grown.name);
  return (
    <p class="text-sm leading-relaxed text-ink-muted" aria-live="polite">
      {alike >= 0.6 ? "It moves much like what you already own." : alike >= 0.3 ? "It moves partly with what you already own." : "It moves mostly apart from what you already own."}{" "}
      {grown.share - grown.from >= 0.02
        ? `${capital(name)} would go from ${percent(grown.from)} to ${percent(grown.share)} of your daily swings.`
        : "This much would barely change what your portfolio rides on."}
    </p>
  );
}
