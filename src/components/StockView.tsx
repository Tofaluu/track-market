// One stock: its name and its explained price chart.
import { store } from "../state";
import type { Stock } from "../stocks";
import { ChartView } from "./ChartView";
import { shareCount } from "./TradeHistory";
import { btn, size } from "./ui";

export function StockView({ stock }: { stock: Stock }) {
  const shares = store.positions.value.find((position) => position.symbol === stock.symbol)?.quantity;
  return (
    <div class="flex h-full flex-col">
      <header class="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line px-4 py-4 sm:px-6">
        <div class="min-w-0">
          <h2 class="truncate text-xl font-semibold tracking-[-0.01em] text-ink">{stock.name}</h2>
          <p class="mt-0.5 truncate text-sm text-ink-muted">
            <span class="font-medium text-ink-soft">{stock.symbol}</span>
            {[stock.currency, stock.sector, shares && `You own ${shareCount(shares)} ${shares === 1 ? "share" : "shares"}`].filter(Boolean).map((text) => ` · ${text}`)}
          </p>
        </div>
        <div class="flex items-center gap-2 max-sm:w-full">
          <button type="button" onClick={() => (store.isTradeModalOpen.value = true)} class={`${btn.primary} ${size.md} max-sm:flex-1`}>
            Trade
          </button>
          {store.isListed(stock.symbol) ? (
            <button
              type="button"
              onClick={() => store.removeStock(stock.symbol)}
              title="Remove from watchlist"
              aria-label={`Remove ${stock.symbol} from watchlist`}
              class={`${btn.ghost} h-8 w-8 hover:text-down`}
            >
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
              </svg>
            </button>
          ) : (
            <button type="button" onClick={() => store.addVisiting()} class={`${btn.secondary} ${size.md}`}>
              Add to watchlist
            </button>
          )}
        </div>
      </header>
      <ChartView stock={stock} />
    </div>
  );
}
