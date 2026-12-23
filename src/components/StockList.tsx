// Left rail: the portfolio, a search that covers every US and Canadian listing, what's owned and what's watched.
import { computed } from "@preact/signals";
import { memo } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import { formatMoney, formatPercentChange, formatPrice } from "../format";
import { portfolioMoves } from "../portfolio";
import { isWide } from "../screen";
import { searchListings, type Listing } from "../services/yahooFinance";
import { store } from "../state";
import type { Stock } from "../stocks";
import { accountValue } from "./PortfolioView";
import { StatusBar } from "./StatusBar";
import { Account, Brand } from "./Toolbar";
import { input } from "./ui";
import { usePriceTick, useRevealed } from "./usePriceTick";

function Change({ percent, class: extra = "" }: { percent: number; class?: string }) {
  const up = percent > 0;
  const isFlat = Math.abs(percent) < 0.005;
  return (
    <span class={`shrink-0 whitespace-nowrap tabular-nums ${isFlat ? "text-ink-muted" : up ? "text-up" : "text-down"} ${extra}`}>
      {formatPercentChange(percent)}
      <span aria-hidden="true">{isFlat ? "" : up ? " ↑" : " ↓"}</span>
    </span>
  );
}

const rowClass = (selected: boolean) =>
  `flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-3 py-2 text-left transition-[background-color,transform] duration-150 ease-out active:scale-[0.985] ${
    selected ? "bg-raised-hover" : "hover:bg-raised active:bg-raised-hover"
  }`;

const owned = computed(() => new Set(store.positions.value.map((position) => position.symbol)));
/** As the list shows them: owned first, then watched */
export const listOrder = computed(() => [...store.stocks.value].sort((a, b) => Number(owned.value.has(b.symbol)) - Number(owned.value.has(a.symbol))));

// Memoized so a price tick only re-renders the rows whose quote changed.
const WatchlistRow = memo(function WatchlistRow({ stock, selected }: { stock: Stock; selected: boolean }) {
  const pending = stock.synced === false;
  const tick = usePriceTick(pending ? null : stock.price);
  const reveal = useRevealed(pending) ? "enter-fade" : "";
  return (
    <li>
      <button type="button" aria-current={selected ? "page" : undefined} class={rowClass(selected)} onClick={() => store.open(stock.symbol)}>
        <span class="flex w-full items-baseline justify-between gap-3">
          <span class="text-sm font-semibold text-ink">{stock.symbol}</span>
          {pending ? (
            <span class="h-3.5 w-14 animate-pulse rounded bg-raised-hover" aria-label="Loading price" />
          ) : (
            <span class={`text-sm font-medium tabular-nums text-ink ${reveal}`}>
              <span {...tick}>
                {stock.currency !== store.currency.value && (stock.currency === "USD" ? "US" : "CA")}
                {formatPrice(stock.price)}
              </span>
            </span>
          )}
        </span>
        <span class="flex w-full items-baseline justify-between gap-3 text-xs">
          <span class="truncate text-ink-muted">{stock.name}</span>
          {pending ? <span class="shrink-0 text-ink-faint">—</span> : <Change percent={stock.percentChange} class={reveal} />}
        </span>
      </button>
    </li>
  );
});

function PortfolioRow() {
  const moves = portfolioMoves.value;
  const value = accountValue();
  const values = moves && moves !== "failed" ? moves.values : [];
  return (
    <button
      type="button"
      aria-current={store.selectedSymbol.value === null && !store.shared.value ? "page" : undefined}
      onClick={() => store.open(null)}
      class={rowClass(store.selectedSymbol.value === null && !store.shared.value)}
    >
      <span class="flex w-full items-baseline justify-between gap-3">
        <span class="text-sm font-semibold text-ink">Portfolio</span>
        <span class="text-sm font-medium tabular-nums text-ink">{value === null ? "—" : formatMoney(value)}</span>
      </span>
      <span class="flex w-full items-baseline justify-between gap-3 text-xs">
        <span class="text-ink-muted">{store.isSample.value ? "Sample" : "Yours"}</span>
        {values.length > 1 && <Change percent={(values[values.length - 1] / values[values.length - 2] - 1) * 100} />}
      </span>
    </button>
  );
}

/** Listings matching what's typed, a moment after typing stops. */
function useListings(query: string) {
  const [found, setFound] = useState<{ query: string; listings: Listing[] | null }>({ query: "", listings: [] });
  useEffect(() => {
    if (!query) return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      void searchListings(query)
        .then((listings) => (listings?.length === 0 ? searchListings(query, true) : listings))
        .then((listings) => isCurrent && setFound({ query, listings }));
    }, 250);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [query]);
  return found.query === query ? { isLoading: false, listings: found.listings } : { isLoading: query !== "", listings: [] };
}

export function StockList() {
  const query = store.searchQuery.value.trim();
  const { isLoading, listings } = useListings(query);
  const filtered = new Set(store.filteredStocks.value);
  const matches = listOrder.value.filter((stock) => filtered.has(stock));
  // Yahoo can see past a typo to a stock that's already here
  const stocks = matches.length > 0 ? matches : store.stocks.value.filter((stock) => listings?.some((listing) => listing.symbol === stock.symbol));
  const listed = new Set(store.stocks.value.map((stock) => stock.symbol));
  const others = (listings ?? []).filter((listing) => !listed.has(listing.symbol));
  const isOnScreen = store.isListOpen.value && store.selectedSymbol.value === null;

  const openFirst = () => {
    const exact = query.toUpperCase();
    const match = stocks.find((stock) => stock.symbol === exact) ?? others.find((listing) => listing.symbol === exact) ?? stocks[0] ?? others[0];
    if (!match) return;
    if (listed.has(match.symbol)) {
      store.searchQuery.value = "";
      store.open(match.symbol);
    } else {
      store.addListing(match as Listing);
    }
  };

  return (
    <aside aria-label="Stocks" class={`h-full w-full shrink-0 flex-col border-r border-line bg-canvas md:flex md:w-72 ${isOnScreen ? "flex" : "hidden"}`}>
      {isWide.value && (
        <div class="flex h-14 shrink-0 items-center justify-between pr-1.5 pl-4">
          <Brand />
          <Account />
        </div>
      )}
      <div class="space-y-2 p-1.5 max-md:pt-3 md:pt-0">
        <form
          role="search"
          class="relative mx-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            openFirst();
          }}
        >
          <label for="stock-search" class="sr-only">
            Search stocks by name or symbol
          </label>
          <svg class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            id="stock-search"
            type="search"
            autocomplete="off"
            value={store.searchQuery.value}
            onInput={(event) => (store.searchQuery.value = event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") store.searchQuery.value = "";
            }}
            placeholder="Search any stock"
            class={`${input} h-9 pl-8`}
          />
        </form>
        <PortfolioRow />
      </div>

      <div class="flex-1 overflow-y-auto px-1.5 pb-4">
        {[
          { name: "You own", list: stocks.filter((stock) => owned.value.has(stock.symbol)) },
          { name: "Watching", list: stocks.filter((stock) => !owned.value.has(stock.symbol)) },
        ].map(
          ({ name, list }) =>
            list.length > 0 && (
              <section key={name} aria-label={name}>
                <h2 class="px-3 pt-2 pb-1 text-xs text-ink-subtle">{name}</h2>
                <ul>
                  {list.map((stock) => (
                    <WatchlistRow key={stock.symbol} stock={stock} selected={store.selectedSymbol.value === stock.symbol} />
                  ))}
                </ul>
              </section>
            ),
        )}
        {!query && stocks.length === 0 && <p class="px-3 py-6 text-sm text-ink-muted">Your watchlist is empty. Search for a company to add it.</p>}

        {query && (
          <section aria-label="Search results" aria-busy={isLoading} class="mt-3">
            {others.length > 0 && <h3 class="px-3 pb-1 text-xs text-ink-subtle">Add to watchlist</h3>}
            <ul class="space-y-0.5">
              {others.map((listing) => (
                <li key={listing.symbol}>
                  <button type="button" class={rowClass(false)} onClick={() => store.addListing(listing)}>
                    <span class="flex w-full items-baseline justify-between gap-3">
                      <span class="text-sm font-semibold text-ink">{listing.symbol}</span>
                      <span class="shrink-0 text-2xs text-ink-subtle">{listing.exchange}</span>
                    </span>
                    <span class="w-full truncate text-xs text-ink-muted">{listing.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!isLoading && others.length === 0 && (stocks.length === 0 || listings === null) && (
              <p class="px-3 py-3 text-sm text-ink-muted" role="status">
                {listings === null ? "Search isn’t working right now. Try again in a moment." : `No US or Canadian stock matches “${query}”.`}
              </p>
            )}
          </section>
        )}
      </div>
      {isWide.value && <StatusBar />}
    </aside>
  );
}
