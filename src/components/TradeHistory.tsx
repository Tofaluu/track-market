// Every trade, and what the stock has done since.
import { useState } from "preact/hooks";
import { formatPart } from "../explainMove";
import { companyName, formatMoney, formatPrice } from "../format";
import { isGone } from "../stocks";
import { dayOfTrade, inOrder, type Trade } from "../ledger";
import { totalOf } from "../portfolioMove";
import type { HoldingMoves, PortfolioMoves } from "../portfolio";
import { store } from "../state";
import { switchesOf } from "../switches";
import { dayLabel } from "./PortfolioChart";
import { btn, size } from "./ui";

const FIRST_SHOWN = 8;
/** Under this much of what was paid, the company's own part says nothing about the reason for buying it */
const TELLING = 0.03;
/** Nor when the company usually wanders this far on its own in as many days */
const isTelling = (own: number, trade: Trade, { days, soldOutAfter }: HoldingMoves) => {
  const until = soldOutAfter(trade) ?? "9999";
  const usual = Math.sqrt(days.reduce((sum, day) => (day.date > dayOfTrade(trade) && day.date <= until ? sum + day.usual ** 2 : sum), 0));
  return Math.abs(own) >= Math.max(TELLING, usual) * trade.price * trade.quantity;
};
export const shareCount = (shares: number) => shares.toLocaleString("en-US", { maximumFractionDigits: 4 });

/** What a share from a trade is worth now, with the dividends it has paid since. */
const worthNow = (trade: Trade, { latestPrice, dividends }: HoldingMoves) => dividends.reduce((sum, paid) => (paid.date > dayOfTrade(trade) ? sum + paid.amount : sum), latestPrice);

/** What the shares in a trade have made since, and how much of that was the company itself. */
function since(trade: Trade, holding: HoldingMoves): { total: number; own: number } | null {
  if (holding.closes[holding.closes.length - 1].date <= dayOfTrade(trade)) return null;
  const parts = holding.sinceTrade(trade);
  return { total: totalOf(parts), own: parts.own };
}
const signed = (amount: number) => `${amount >= 0 ? "+" : "−"}${formatMoney(Math.abs(amount))}`;

export function TradeHistory({ holdings }: { holdings: PortfolioMoves["holdings"] }) {
  const [showsAll, setShowsAll] = useState(false);
  const trades = inOrder(store.trades.value).reverse();
  const bySymbol = new Map(holdings.map((holding) => [holding.stock.symbol, holding]));
  const sales = trades.filter((trade) => trade.trade_type === "SELL" && bySymbol.has(trade.symbol));
  // What the shares that were sold would have gained since, had they been kept
  const missed = sales.reduce((sum, trade) => sum + trade.quantity * (worthNow(trade, bySymbol.get(trade.symbol)!) - trade.price), 0);
  const canCompare = (trade: Trade) => bySymbol.has(trade.symbol);
  const switches = switchesOf(trades.filter(canCompare), (trade) => worthNow(trade, bySymbol.get(trade.symbol)!) - trade.price);
  const nameOf = (symbol: string) => companyName(bySymbol.get(symbol)!.stock.name);
  const answers = trades.flatMap((trade) => {
    const holding = trade.reason && !trade.isHindsight && !isGone(trade.symbol) ? bySymbol.get(trade.symbol) : undefined;
    const next = holding && since(trade, holding);
    return next ? [isTelling(next.own, trade, holding!) ? Math.sign(next.own) : 0] : [];
  });
  const [right, wrong] = [1, -1].map((answer) => answers.filter((found) => found === answer).length);
  const tint = (part: number) => (part >= 0 ? "text-up" : "text-down");
  return (
    <section aria-labelledby="trades-heading" class="mt-4 text-sm">
      <h3 id="trades-heading" class="font-semibold text-ink">
        Trades, and what happened next
      </h3>
      {Math.abs(missed) >= 1 && (
        <p class="mt-1 max-w-prose leading-relaxed text-ink-muted">
          <strong class="font-semibold text-ink">
            Selling {missed > 0 ? "cost you" : "saved you"} {formatMoney(Math.abs(missed))} so far.
          </strong>{" "}
          That’s what the shares you sold would have {missed > 0 ? "gained" : "lost"} since, not counting what you did with the money.
        </p>
      )}
      {answers.length > 1 && (
        <p class="mt-1 max-w-prose leading-relaxed text-ink-muted">
          <strong class="font-semibold text-ink">
            {right + wrong === 0 ? "No answer yet on your reasons for buying." : `Your reasons for buying: ${right} right so far, ${wrong} not${answers.length > right + wrong ? `, ${answers.length - right - wrong} too early to say` : ""}.`}
          </strong>{" "}
          Only what the company did itself counts.
        </p>
      )}
      <ul class="mt-2 divide-y divide-line border-y border-line">
        {trades.slice(0, showsAll ? undefined : FIRST_SHOWN).map((trade) => {
          const holding = bySymbol.get(trade.symbol);
          const next = holding && !isGone(trade.symbol) ? since(trade, holding) : undefined;
          const isSoldOut = holding?.soldOutAfter(trade) !== undefined;
          const name = holding ? companyName(holding.stock.name) : trade.symbol;
          return (
            <li key={trade.id} class="group flex items-center gap-3 py-2.5">
              <div class="min-w-0 flex-1">
                <p class="truncate text-ink-soft">
                  {trade.trade_type === "BUY" ? "Bought" : "Sold"} {shareCount(trade.quantity)} {name} at {formatPrice(trade.price)}
                </p>
                <p class="text-xs text-ink-subtle">
                  <time dateTime={trade.created_at}>{dayLabel(dayOfTrade(trade), true)}</time>
                </p>
                {switches.has(trade.id) && (
                  <p class="mt-1 text-xs leading-relaxed text-ink-muted">
                    You put {switches.get(trade.id)!.spent < trade.price * trade.quantity * 0.9 ? "some of it" : "it"} into {switches.get(trade.id)!.into.map(nameOf).join(" and ")}.{" "}
                    <span class="font-medium text-ink">
                      {Math.abs(switches.get(trade.id)!.gained) < 1 ? "The swap has made no difference." : `The swap has ${switches.get(trade.id)!.gained > 0 ? "made" : "cost"} you ${formatMoney(Math.abs(switches.get(trade.id)!.gained))} so far.`}
                    </span>
                  </p>
                )}
                {trade.reason && (
                  <p class="mt-1 text-xs leading-relaxed text-ink-muted">
                    “{trade.reason}”{" "}
                    {trade.isHindsight && <span class="font-medium text-ink">Written afterwards, so it isn’t scored.</span>}
                    {next && !trade.isHindsight && (
                      <span class="font-medium text-ink">
                        {!isTelling(next.own, trade, holding!)
                          ? `No answer yet: ${name} hasn’t moved further on its own than it usually does.`
                          : `${next.own > 0 ? "Right" : "Wrong"}${isSoldOut ? "" : " so far"}: ${name} itself ${next.own > 0 ? "added" : "cost"} ${formatMoney(Math.abs(next.own))}.`}
                      </span>
                    )}
                  </p>
                )}
              </div>
              {next && (
                <p class="shrink-0 text-right text-xs tabular-nums text-ink-subtle">
                  <span class="block">
                    {trade.trade_type === "BUY" ? (
                      <>
                        <span class={`text-sm font-medium ${tint(next.total)}`}>{signed(next.total)}</span> {isSoldOut ? "until sold" : "since"}
                      </>
                    ) : (
                      <>
                        <span class={`text-sm font-medium ${tint(-next.total)}`}>{formatMoney(Math.abs(next.total))}</span> {next.total > 0 ? "missed" : "avoided"}
                      </>
                    )}
                  </span>
                  <span class="block">
                    {formatPart(next.total / (trade.price * trade.quantity))}
                    {Math.abs(next.own) >= 0.5 && `, ${signed(next.own)} on its own`}
                  </span>
                </p>
              )}
              {!store.inAccount.value && (
                <button type="button" onClick={() => store.removeTrade(trade.id)} aria-label={`Remove this ${trade.symbol} trade`} title="Remove" class={`${btn.ghost} h-7 w-7 shrink-0`}>
                  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {trades.length > FIRST_SHOWN && !showsAll && (
        <button type="button" onClick={() => setShowsAll(true)} class={`${btn.ghost} ${size.sm} mt-2`}>
          Show all {trades.length}
        </button>
      )}
    </section>
  );
}
