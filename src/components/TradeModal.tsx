// Paper-trade dialog.
import { useEffect, useState } from "preact/hooks";
import { store } from "../state";
import { formatMoney, formatPrice } from "../format";
import type { Stock } from "../stocks";
import { pastPrice, type PastPrice } from "../importTrades";
import { fetchDailyHistory, formatYahooSymbol, tradingDay, type StockSplit } from "../services/yahooFinance";
import { Dialog, DialogHeader } from "./Dialog";
import { dayLabel } from "./PortfolioChart";
import { TradeEffect } from "./TradeEffect";
import { shareCount } from "./TradeHistory";
import { isHindsight } from "../ledger";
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
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const today = tradingDay(Date.now() / 1000);
  const [date, setDate] = useState(today);
  const isPast = date !== today;
  const [past, setPast] = useState<{ asked: string; found: (PastPrice & { splits: StockSplit[] }) | null } | null>(null);
  useEffect(() => {
    if (!isPast) return;
    let isCurrent = true;
    void Promise.all([pastPrice(stock.symbol, date, stock.currency), fetchDailyHistory(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), "10y")]).then(
      ([found, { splits }]) => isCurrent && setPast({ asked: date, found: found && { ...found, splits } }),
    );
    return () => {
      isCurrent = false;
    };
  }, [date]);

  const currency = store.currency.value;
  const grew = isPast && past?.asked === date && past.found ? past.found.splits.filter((split) => split.date > past.found!.date).reduce((product, split) => product * split.ratio, 1) : 1;
  const pastFound = isPast && past?.asked === date ? past.found : null;
  const quote = isPast ? pastFound : store.priceNow(stock);
  const priceAvailable = quote !== null;
  const price = quote ? (currency === "CAD" ? quote.price : quote.usd) : 0;

  const numShares = /^\d*\.?\d+$/.test(shares.trim()) ? Number(shares) : 0;
  const cash = store.cash.value;
  const ownedShares = store.positions.value.find((p) => p.symbol === stock.symbol)?.quantity || 0;
  const maxShares = tradeType === "BUY" ? priceAvailable ? Math.max(0, Math.floor(cash / price)) : 0 : ownedShares;
  // An imported account has no set cash: money goes in when a trade needs it
  const addsMoney = store.isFunded.value && !store.inAccount.value && tradeType === "BUY";
  // What was affordable on a past day depends on every trade since, so that's checked when it's placed
  const exceedsLimit = !isPast && numShares > maxShares && !addsMoney;

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    if (numShares <= 0 || loading || !priceAvailable) return;
    setLoading(true);
    setErrorMsg("");
    const problem = await store
      .placeTrade(stock, tradeType, numShares, pastFound ?? undefined, tradeType === "BUY" ? reason.trim() : undefined)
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
              inputMode="decimal"
              min="0"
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
            ? `${pastFound && pastFound.date !== date ? `Markets were closed, so this uses the ${dayLabel(pastFound.date)} close.` : "The price is that day’s close."}${grew !== 1 ? ` The stock has split since, so 1 share then is ${shareCount(grew)} now.` : ""}`
            : !store.isMarketOpen.value
              ? "Markets are closed, so this uses the latest price."
            : addsMoney
              ? "Anything past your cash counts as money you add."
              : tradeType === "BUY"
            ? `Your cash covers up to ${maxShares} ${maxShares === 1 ? "share" : "shares"}.`
            : `You own ${ownedShares} ${ownedShares === 1 ? "share" : "shares"}.`}
        </p>

        {!store.inAccount.value && (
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
          <Row label={`Price (${currency})`} value={priceAvailable ? formatPrice(price) : isPast ? (past?.asked === date ? "No price that day" : "Loading…") : "Waiting for quote"} />
          <Row label={`Estimated total (${currency})`} value={formatMoney(price * numShares)} strong />
          <div class="border-t border-line pt-2" />
          <Row label="Cash available" value={formatMoney(cash)} />
          <Row label={grew === 1 ? "Shares owned" : "Shares owned now"} value={shareCount(ownedShares)} />
        </dl>

        {tradeType === "BUY" && !store.inAccount.value && (
          <div class="space-y-1.5">
            <label for="trade-reason" class="block text-sm font-medium text-ink-soft">
              Why this company? <span class="font-normal text-ink-subtle">Optional</span>
            </label>
            <input
              id="trade-reason"
              value={reason}
              maxLength={140}
              autocomplete="off"
              aria-describedby="reason-hint"
              onInput={(e) => setReason((e.target as HTMLInputElement).value)}
              class={`${input} h-9 w-full`}
            />
            <p id="reason-hint" class="text-xs text-ink-subtle">{isPast && isHindsight(date) ? "You already know how this turned out, so it won’t be scored." : "Your trades will show if the company proved you right, leaving out its market and sector."}</p>
          </div>
        )}

        {tradeType === "BUY" && !isPast && <TradeEffect stock={stock} amount={price * numShares} />}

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
