// Paper-trade dialog.
import { useEffect, useState } from "preact/hooks";
import { store } from "../state";
import { formatPrice } from "../format";
import type { Stock } from "../stocks";
import { pastPriceInCad } from "../importTrades";
import { fetchDailyHistory, formatYahooSymbol, tradingDay, type StockSplit } from "../services/yahooFinance";
import { Dialog, DialogHeader } from "./Dialog";
import { btn, input, segment, segmented, size } from "./ui";

type TradeModalProps = {
  isOpen: boolean;
  onClose: () => void;
};

export function TradeModal({ isOpen, onClose }: TradeModalProps) {
  const stock = store.selectedStock.value;
  if (!isOpen || !stock) return null;
  return <TradeDialog stock={stock} onClose={onClose} />;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div class="flex items-baseline justify-between gap-3">
      <dt class="text-ink-muted">{label}</dt>
      <dd class={`tabular-nums ${strong ? "font-semibold text-ink" : "text-ink-soft"}`}>{value}</dd>
    </div>
  );
}

function TradeDialog({ stock, onClose }: { stock: Stock; onClose: () => void }) {
  const [tradeType, setTradeType] = useState<"BUY" | "SELL">("BUY");
  const [shares, setShares] = useState("1");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const today = tradingDay(Date.now() / 1000);
  const [date, setDate] = useState(today);
  const isPast = date !== today;
  const [past, setPast] = useState<{ date: string; price: number | null; splits: StockSplit[] } | null>(null);
  useEffect(() => {
    if (!isPast) return;
    let isCurrent = true;
    void Promise.all([pastPriceInCad(stock.symbol, date, stock.currency), fetchDailyHistory(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), "10y")]).then(
      ([price, { splits }]) => isCurrent && setPast({ date, price, splits }),
    );
    return () => {
      isCurrent = false;
    };
  }, [date]);

  const rate = store.usdToCad.value;
  const isDisplayCad = store.displayCurrency.value === "CAD" || rate === null;
  const currencyLabel = isDisplayCad ? "CAD" : "USD";
  const price = !isPast ? store.priceInCad(stock) : past?.date === date ? past.price : null;
  const priceAvailable = price !== null;
  const priceCad = price ?? 0;
  const toDisplay = (cad: number) => (isDisplayCad ? cad : cad / rate);

  // Imported portfolios can hold part of a share, which has to be sellable
  const numShares = (tradeType === "BUY" ? /^\d+$/ : /^\d*\.?\d+$/).test(shares.trim()) ? Number(shares) : 0;
  const cashCad = store.cash.value;
  const ownedShares = store.positions.value.find((p) => p.symbol === stock.symbol)?.quantity || 0;
  const maxShares = tradeType === "BUY" ? priceAvailable ? Math.max(0, Math.floor(cashCad / priceCad)) : 0 : ownedShares;
  // What was affordable on a past day depends on every trade since, so that's checked when it's placed
  const exceedsLimit = !isPast && numShares > maxShares;

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    if (numShares <= 0 || loading || !priceAvailable) return;
    setLoading(true);
    setErrorMsg("");
    const problem = await store
      .placeTrade(stock, tradeType, numShares, isPast && past ? { date, price: priceCad, splits: past.splits } : undefined)
      .catch(() => "The order didn’t go through. Try again.");
    setLoading(false);
    if (problem) setErrorMsg(problem);
    else onClose();
  };

  return (
    <Dialog onClose={onClose} labelledBy="trade-title" width="max-w-sm">
      <DialogHeader id="trade-title" title={`Trade ${stock.symbol}`} description={stock.name} onClose={onClose} />

      <form onSubmit={handleSubmit} class="space-y-5 px-5 py-5">
        <div class={`${segmented} w-full`} role="group" aria-label="Order side">
          {(["BUY", "SELL"] as const).map((side) => (
            <button
              key={side}
              type="button"
              aria-pressed={tradeType === side}
              onClick={() => {
                setTradeType(side);
                setErrorMsg("");
              }}
              class={`${segment(tradeType === side)} h-8 flex-1 text-sm`}
            >
              {side === "BUY" ? "Buy" : "Sell"}
            </button>
          ))}
        </div>

        <div class="flex items-end justify-between gap-3">
          <div class="space-y-1.5">
            <label for="trade-shares" class="block text-sm font-medium text-ink-soft">
              Shares
            </label>
            <input
              id="trade-shares"
              data-autofocus
              type="number"
              inputMode="numeric"
              min="1"
              step="any"
              value={shares}
              aria-describedby="trade-limit"
              onInput={(e) => setShares((e.target as HTMLInputElement).value)}
              class={`${input} h-10 w-32 text-base font-medium tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
            />
          </div>
          <button
            type="button"
            onClick={() => setShares(String(maxShares))}
            disabled={maxShares === 0 || isPast}
            class={`${btn.secondary} ${size.md} h-10`}
          >
            Max ({maxShares})
          </button>
        </div>
        <p id="trade-limit" class="-mt-3 text-xs text-ink-subtle">
          {isPast
            ? "The price is that day’s close."
            : tradeType === "BUY"
            ? `Your cash covers up to ${maxShares} ${maxShares === 1 ? "share" : "shares"}.`
            : `You own ${ownedShares} ${ownedShares === 1 ? "share" : "shares"}.`}
        </p>

        {!store.user.value && (
          <div class="flex items-center justify-between gap-3">
            <label for="trade-date" class="text-sm font-medium text-ink-soft">
              Date
            </label>
            <input
              id="trade-date"
              type="date"
              value={date}
              max={today}
              min={`${Number(today.slice(0, 4)) - 9}${today.slice(4)}`}
              required
              onInput={(e) => {
                setDate((e.target as HTMLInputElement).value || today);
                setErrorMsg("");
              }}
              class={`${input} h-9 w-40 [color-scheme:dark]`}
            />
          </div>
        )}

        <dl class="space-y-2 rounded-lg border border-line bg-canvas px-4 py-3 text-sm">
          <Row label={`Price (${currencyLabel})`} value={priceAvailable ? formatPrice(toDisplay(priceCad)) : isPast ? (past?.date === date ? "No price that day" : "Loading…") : "Waiting for quote"} />
          <Row label={`Estimated total (${currencyLabel})`} value={formatPrice(toDisplay(priceCad * numShares))} strong />
          <div class="border-t border-line pt-2" />
          <Row label="Cash available" value={formatPrice(toDisplay(cashCad))} />
          <Row label="Shares owned" value={String(ownedShares)} />
        </dl>

        {(errorMsg || exceedsLimit) && (
          <p role="alert" class="text-sm text-down">
            {errorMsg ||
              (tradeType === "BUY"
                ? "That’s more than your cash covers. Lower the number of shares."
                : "You can’t sell more shares than you own.")}
          </p>
        )}

        <button
          type="submit"
          disabled={loading || numShares <= 0 || exceedsLimit || !priceAvailable}
          class={`${btn.primary} ${size.lg} w-full`}
        >
          {loading
            ? "Placing order…"
            : `${tradeType === "BUY" ? "Buy" : "Sell"} ${numShares > 0 ? numShares : ""} ${stock.symbol}`.replace(/\s+/g, " ")}
        </button>
      </form>
    </Dialog>
  );
}
