// The app's state: the watchlist, the paper-trading account and what's on screen.
import { computed, effect, signal } from "@preact/signals";
import type { User } from "@supabase/supabase-js";
import { MAX_STOCKS } from "./constants";
import type { Imported } from "./importTrades";
import { adjustForSplits, roundCents, settle, STARTING_CASH_CAD, tradeProblem, type Trade } from "./ledger";
import { isMarketOpen } from "./marketHours";
import { buildSampleTrades, SAMPLE_SYMBOLS } from "./samplePortfolio";
import { supabase } from "./services/supabase";
import { fetchDailyCloses, fetchQuotes, searchListings, type Listing, type Quote, type StockSplit, type Timeframe } from "./services/yahooFinance";
import { getStockExpectedCurrency, type Stock } from "./stocks";
import { newStock, stockFromSymbol } from "./tickerDatabase";

type Toast = { message: string; undo?: () => void };

const WATCHLIST_KEY = "marketpulse_watchlist_v3";
const STARTER_KEY = "marketpulse_starter_untouched";
const UI_KEY = "marketpulse_ui_state";
const GUEST_KEY = "marketpulse_guest_account";

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing or a full disk: the app still works, it just won't remember
  }
}

/** First-time visitors land on a working watchlist instead of an empty one. */
export const STARTER_SYMBOLS = [...SAMPLE_SYMBOLS, "MSFT", "GOOGL"];

type GuestAccount = { trades: Trade[]; isSample: boolean; startingCash?: number };

export type DateRange = { from: string; to: string };

/** The stock in the address bar, and the stretch of its chart if there is one: trackmarket.dev/#/NVDA/2026-10-14/2026-11-19 */
function readAddress(): { symbol: string; range: DateRange | null } | null {
  if (typeof location === "undefined") return null;
  const match = /^#\/([A-Z0-9.^-]{1,12})(?:\/(\d{4}-\d\d-\d\d)\/(\d{4}-\d\d-\d\d))?$/i.exec(location.hash);
  return match && { symbol: match[1].toUpperCase(), range: match[2] < match[3] ? { from: match[2], to: match[3] } : null };
}

export const linkTo = (symbol: string, range: DateRange) => `${location.origin}${location.pathname}#/${symbol}/${range.from}/${range.to}`;

/** A stock from its symbol. One outside the built-in directory is looked up, as its sector decides how its moves split. */
async function findStock(symbol: string): Promise<Stock> {
  const known = stockFromSymbol(symbol);
  if (known.sector) return known;
  const listing = (await searchListings(symbol.replace(/\.US$/, "")))?.find((found) => found.symbol === symbol);
  return listing ? newStock(listing) : known;
}

class StockStore {
  private savedStocks = read<Stock[]>(WATCHLIST_KEY);
  private savedUi = read<{ displayCurrency?: "CAD" | "USD" }>(UI_KEY);
  private savedGuest = read<GuestAccount>(GUEST_KEY);

  stocks = signal<Stock[]>(Array.isArray(this.savedStocks) ? this.savedStocks : STARTER_SYMBOLS.map(stockFromSymbol));
  /** Nothing selected means the portfolio is open. */
  selectedSymbol = signal<string | null>(null);
  timeframe = signal<Timeframe>("1D");
  /** A stretch of the chart that a link asked for */
  linkedRange = signal<DateRange | null>(null);
  /** Phones show one thing at a time, so the list is a screen of its own there. */
  isListOpen = signal(false);
  searchQuery = signal("");

  isMarketOpen = signal(isMarketOpen());
  isSyncing = signal(false);
  /** When quotes last arrived, or null before the first ones */
  lastQuotesAt = signal<Date | null>(null);
  syncFailed = signal(false);
  usdToCad = signal<number | null>(null);

  user = signal<User | null>(null);
  isAuthModalOpen = signal(false);
  isPasswordRecovery = signal(false);
  isTradeModalOpen = signal(false);
  isImportOpen = signal(false);
  displayCurrency = signal<"CAD" | "USD">(this.savedUi?.displayCurrency ?? "CAD");
  toast = signal<Toast | null>(null);

  /** As they were made, in the shares of the day */
  private rawTrades = signal<Trade[]>(this.savedGuest?.trades ?? []);
  splits = signal<Record<string, StockSplit[]>>({});
  /** Restated in today's shares, so they line up with today's prices */
  trades = computed(() => adjustForSplits(this.rawTrades.value, this.splits.value));
  startingCash = signal(this.savedGuest?.startingCash ?? STARTING_CASH_CAD);
  isSample = signal(this.savedGuest?.isSample ?? false);
  /** true while there's no telling yet whether the portfolio is empty */
  isAccountLoading = signal(this.savedGuest === null);
  /** The sample is bought at real prices, so it can't be made without them */
  sampleFailed = signal(false);
  /** The database keeps the cash of a signed-in account; everyone else's is worked out from their trades. */
  private accountCash = signal<number | null>(null);
  private balance = computed(() => settle(this.trades.value, this.startingCash.value));
  cash = computed(() => this.accountCash.value ?? this.balance.value.cash);
  positions = computed(() => this.balance.value.positions);

  selectedStock = computed(() => this.stocks.value.find((stock) => stock.symbol === this.selectedSymbol.value) ?? null);
  canAdd = computed(() => this.stocks.value.length < MAX_STOCKS);
  filteredStocks = computed(() => {
    const query = this.searchQuery.value.trim().toLowerCase();
    if (!query) return this.stocks.value;
    return this.stocks.value.filter((stock) => `${stock.symbol} ${stock.name} ${stock.sector}`.toLowerCase().includes(query));
  });

  constructor() {
    effect(() => write(WATCHLIST_KEY, this.stocks.value));
    effect(() => write(UI_KEY, { displayCurrency: this.displayCurrency.value }));
    if (this.savedStocks === null) write(STARTER_KEY, true);
    if (typeof window === "undefined") return;

    // A password-reset email link opens the reset form right away
    if (window.location.hash.includes("type=recovery")) {
      this.isPasswordRecovery.value = true;
      this.isAuthModalOpen.value = true;
    }
    void this.openFromAddress();
    window.addEventListener("hashchange", () => void this.openFromAddress());

    let account: string | null | undefined;
    supabase.auth.onAuthStateChange((event, session) => {
      this.user.value = session?.user ?? null;
      if (event === "PASSWORD_RECOVERY") {
        this.isPasswordRecovery.value = true;
        this.isAuthModalOpen.value = true;
      }
      const id = session?.user.id ?? null;
      // Fires again on every token refresh, when nothing about the account has changed
      if (id === account) return;
      account = id;
      // Supabase calls made inside this callback would wait on it forever
      setTimeout(() => void (id ? this.loadAccount() : this.loadGuest()));
    });
  }

  // --- What's on screen ---

  open(symbol: string | null) {
    this.isListOpen.value = false;
    if (this.selectedSymbol.value === symbol) return;
    this.selectedSymbol.value = symbol;
    if (symbol !== (readAddress()?.symbol ?? null)) history.pushState(null, "", symbol ? `#/${symbol}` : location.pathname + location.search);
  }

  private async openFromAddress() {
    const address = readAddress();
    if (!address) {
      this.selectedSymbol.value = null;
      return;
    }
    const { symbol, range } = address;
    if (!this.stocks.value.some((stock) => stock.symbol === symbol)) {
      // A shared link can name any stock, or none at all
      const stock = await findStock(symbol);
      if (!stock.sector) return this.showToast(`${symbol} isn’t a US or Canadian stock TrackMarket can find.`);
      this.addStock(stock);
    }
    this.linkedRange.value = range;
    this.selectedSymbol.value = symbol;
  }

  refreshMarketStatus() {
    this.isMarketOpen.value = isMarketOpen();
  }

  showToast(message: string, undo?: () => void) {
    const toast = { message, undo };
    this.toast.value = toast;
    setTimeout(() => {
      if (this.toast.value === toast) this.toast.value = null;
    }, undo ? 7000 : 3500);
  }

  // --- Quotes ---

  private applyQuotes(quotes: Record<string, Quote>) {
    let changed = false;
    const next = this.stocks.value.map((stock) => {
      const quote = quotes[stock.symbol];
      if (!quote) return stock;
      const name = stock.name === stock.symbol && quote.name ? quote.name : stock.name;
      // Rows whose quote didn't move keep their object, so they skip re-rendering
      if (stock.synced !== false && stock.price === quote.price && stock.change === quote.change && stock.name === name) return stock;
      changed = true;
      const { price, change, percentChange } = quote;
      return { ...stock, name, price, change, percentChange, currency: quote.currency ?? stock.currency, synced: true };
    });
    if (changed) this.stocks.value = next;
  }

  async syncQuotes(): Promise<void> {
    if (this.isSyncing.value || this.stocks.value.length === 0) return;
    this.isSyncing.value = true;
    const [quotes, rates] = await Promise.all([fetchQuotes(this.stocks.value), fetchDailyCloses("USDCAD=X", "2y")]);
    this.applyQuotes(quotes);
    if (rates.length > 0) this.usdToCad.value = rates[rates.length - 1].close;
    this.syncFailed.value = Object.keys(quotes).length === 0;
    this.isSyncing.value = false;
    if (this.syncFailed.value) return;
    this.lastQuotesAt.value = new Date();
    if (this.sampleFailed.value && !this.user.value) void this.loadSample();
  }

  private async syncNew(stocks: Stock[]) {
    this.applyQuotes(await fetchQuotes(stocks));
  }

  // --- Watchlist ---

  private addStock(stock: Stock) {
    write(STARTER_KEY, false);
    this.stocks.value = [...this.stocks.value, stock];
    if (this.user.value) void supabase.from("watchlists").insert({ user_id: this.user.value.id, symbol: stock.symbol }).then();
    void this.syncNew([stock]);
  }

  addListing(listing: Listing) {
    if (!this.stocks.value.some((stock) => stock.symbol === listing.symbol)) {
      if (!this.canAdd.value) return this.showToast(`Your watchlist is full (${MAX_STOCKS} stocks).`);
      this.addStock(newStock(listing));
    }
    this.searchQuery.value = "";
    this.open(listing.symbol);
  }

  removeStock(symbol: string) {
    const before = this.stocks.value;
    const removed = before.find((stock) => stock.symbol === symbol);
    if (!removed) return;
    if (this.positions.value.some((position) => position.symbol === symbol)) {
      return this.showToast(`You own ${symbol}. Sell your shares before removing it.`);
    }
    write(STARTER_KEY, false);
    this.stocks.value = before.filter((stock) => stock !== removed);
    if (this.user.value) void supabase.from("watchlists").delete().match({ user_id: this.user.value.id, symbol }).then();
    this.open(null);
    this.showToast(`Removed ${symbol}.`, () => {
      if (this.stocks.value.some((stock) => stock.symbol === symbol)) return;
      this.addStock(removed);
      this.open(symbol);
    });
  }

  /** Everything owned stays on the watchlist, which is where its price comes from. */
  private listHoldings() {
    return this.listStocks(this.positions.value.map((position) => position.symbol));
  }

  private async listStocks(symbols: string[]) {
    const isListed = (symbol: string) => this.stocks.value.some((stock) => stock.symbol === symbol);
    const found = await Promise.all([...new Set(symbols)].filter((symbol) => !isListed(symbol)).map(findStock));
    const missing = found.filter((stock) => !isListed(stock.symbol));
    if (missing.length === 0) return;
    this.stocks.value = [...this.stocks.value, ...missing];
    void this.syncNew(missing);
  }

  // --- The paper-trading account ---

  private async loadGuest() {
    this.accountCash.value = null;
    const saved = read<GuestAccount>(GUEST_KEY);
    if (saved) {
      this.showGuest(saved);
      this.isAccountLoading.value = false;
      this.listHoldings();
    } else {
      await this.loadSample();
    }
  }

  async loadSample() {
    this.isAccountLoading.value = true;
    const trades = await buildSampleTrades();
    // Signed in while the sample was loading
    if (this.user.value) return;
    this.showGuest({ trades: trades ?? [], isSample: trades !== null });
    this.sampleFailed.value = trades === null;
    this.isAccountLoading.value = false;
    if (trades) this.saveGuest();
    this.listHoldings();
  }

  startFresh() {
    this.replaceGuest({ trades: [], isSample: false }, "Started an empty portfolio.");
  }

  async importTrades({ trades, startingCash }: Imported) {
    // The starter list is only an example, so it makes way for the real thing
    if (read<boolean>(STARTER_KEY)) {
      const symbols = new Set(trades.map((trade) => trade.symbol));
      this.stocks.value = this.stocks.value.filter((stock) => symbols.has(stock.symbol));
      write(STARTER_KEY, false);
    }
    // Sold stocks need their sector too, to split what they did while they were held
    await this.listStocks(trades.map((trade) => trade.symbol));
    this.replaceGuest({ trades, isSample: false, startingCash }, `Imported ${trades.length} ${trades.length === 1 ? "trade" : "trades"}.`);
  }

  /** Swaps in another portfolio, with a way back to the one it replaces. */
  private replaceGuest(next: GuestAccount, message: string) {
    const before = this.guestAccount();
    this.showGuest(next);
    this.sampleFailed.value = false;
    this.saveGuest();
    this.showToast(message, before.trades.length > 0 ? () => {
      this.showGuest(before);
      this.saveGuest();
      void this.listHoldings();
    } : undefined);
  }

  private guestAccount = (): GuestAccount => ({ trades: this.rawTrades.value, isSample: this.isSample.value, startingCash: this.startingCash.value });

  private showGuest({ trades, isSample, startingCash = STARTING_CASH_CAD }: GuestAccount) {
    this.rawTrades.value = trades;
    this.isSample.value = isSample;
    this.startingCash.value = startingCash;
  }

  private saveGuest() {
    write(GUEST_KEY, this.guestAccount());
  }

  private async loadAccount() {
    this.isAccountLoading.value = true;
    await Promise.all([this.loadAccountTrades(), this.loadAccountWatchlist()]);
    this.isAccountLoading.value = false;
    this.listHoldings();
  }

  private async loadAccountTrades() {
    const id = this.user.value?.id;
    if (!id) return;
    const [profile, transactions] = await Promise.all([
      supabase.from("profiles").select("cash_balance").eq("id", id).single(),
      supabase.from("transactions").select("*").eq("user_id", id).order("created_at", { ascending: true }),
    ]);
    if (this.user.value?.id !== id) return;
    if (profile.error || transactions.error) {
      this.showToast("Your portfolio couldn’t be loaded. Refresh to try again.");
    }
    this.isSample.value = false;
    this.startingCash.value = STARTING_CASH_CAD;
    this.rawTrades.value = (transactions.data ?? []).map((row) => ({ ...row, quantity: Number(row.quantity), price: Number(row.price) }) as Trade);
    this.accountCash.value = Number(profile.data?.cash_balance ?? STARTING_CASH_CAD);
  }

  private async loadAccountWatchlist() {
    const id = this.user.value?.id;
    if (!id) return;
    const { data } = await supabase.from("watchlists").select("symbol").order("created_at", { ascending: true });
    if (!data || this.user.value?.id !== id) return;
    const saved: string[] = data.map((row) => row.symbol);
    // The starter list is only an example, so it never gets added to a real one
    const local = saved.length > 0 && read<boolean>(STARTER_KEY) ? [] : this.stocks.value.map((stock) => stock.symbol);
    write(STARTER_KEY, false);
    const unsaved = local.filter((symbol) => !saved.includes(symbol));
    if (unsaved.length > 0) await supabase.from("watchlists").insert(unsaved.map((symbol) => ({ user_id: id, symbol })));

    const known = new Map(this.stocks.value.map((stock) => [stock.symbol, stock]));
    const stocks = await Promise.all([...saved, ...unsaved].map(async (symbol) => known.get(symbol) ?? findStock(symbol)));
    if (this.user.value?.id !== id) return;
    this.stocks.value = stocks;
    void this.syncNew(this.stocks.value);
  }

  /** A stock's price per share in CAD, rounded the way the account stores it, or null before there is one. */
  priceInCad(stock: Stock): number | null {
    if (stock.synced === false) return null;
    if (getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency) === "CAD") return roundCents(stock.price);
    return this.usdToCad.value === null ? null : roundCents(stock.price * this.usdToCad.value);
  }

  /** Buys or sells now, or on a past day at the price given. Returns what went wrong, or null. */
  async placeTrade(stock: Stock, trade_type: Trade["trade_type"], quantity: number, past?: { date: string; price: number; splits: StockSplit[] }): Promise<string | null> {
    const price = past?.price ?? this.priceInCad(stock);
    if (price === null) return "There’s no price for this stock yet.";
    const order = { symbol: stock.symbol, trade_type, quantity, price };

    if (this.user.value) {
      // A database trigger settles the order, and refuses one the account can't cover
      const { error } = await supabase.from("transactions").insert({ user_id: this.user.value.id, ...order });
      if (error) return error.message;
      await this.loadAccountTrades();
    } else {
      const trade = { id: crypto.randomUUID(), created_at: past ? `${past.date}T20:00:00.000Z` : new Date().toISOString(), ...order };
      const [adjusted] = adjustForSplits([trade], { [stock.symbol]: past?.splits ?? [] });
      const problem = tradeProblem(this.trades.value, adjusted, this.startingCash.value);
      if (problem) return problem;
      if (past) this.splits.value = { ...this.splits.value, [stock.symbol]: past.splits };
      this.rawTrades.value = [...this.rawTrades.value, trade];
      this.saveGuest();
    }
    this.listHoldings();
    this.showToast(`${trade_type === "BUY" ? "Bought" : "Sold"} ${quantity} ${quantity === 1 ? "share" : "shares"} of ${stock.symbol}.`);
    return null;
  }
}

export const store = new StockStore();
