// The app's state: the watchlist, the paper-trading account and what's on screen.
import { computed, effect, signal } from "@preact/signals";
import type { User } from "@supabase/supabase-js";
import { MAX_STOCKS } from "./constants";
import { roundCents, settle, STARTING_CASH_CAD, tradeProblem, type Position, type Trade } from "./ledger";
import { isMarketOpen } from "./marketHours";
import { buildSampleTrades, SAMPLE_SYMBOLS } from "./samplePortfolio";
import { supabase } from "./services/supabase";
import { fetchDailyCloses, fetchQuotes, type Listing, type Quote } from "./services/yahooFinance";
import { getStockExpectedCurrency, type Stock } from "./stocks";
import { newStock, stockFromSymbol } from "./tickerDatabase";

export type ViewMode = "chart" | "ai";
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

type GuestAccount = { trades: Trade[]; isSample: boolean };

/** The stock in the address bar, as in trackmarket.dev/#/NVDA. */
const symbolInAddress = () => (typeof location === "undefined" ? null : (/^#\/([A-Z0-9.^-]{1,12})$/i.exec(location.hash)?.[1].toUpperCase() ?? null));

class StockStore {
  private savedStocks = read<Stock[]>(WATCHLIST_KEY);
  private savedUi = read<{ displayCurrency?: "CAD" | "USD" }>(UI_KEY);
  private savedGuest = read<GuestAccount>(GUEST_KEY);

  stocks = signal<Stock[]>(Array.isArray(this.savedStocks) ? this.savedStocks : STARTER_SYMBOLS.map(stockFromSymbol));
  /** Nothing selected means the portfolio is open. */
  selectedSymbol = signal<string | null>(null);
  viewMode = signal<ViewMode>("chart");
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
  displayCurrency = signal<"CAD" | "USD">(this.savedUi?.displayCurrency ?? "CAD");
  toast = signal<Toast | null>(null);

  trades = signal<Trade[]>(this.savedGuest?.trades ?? []);
  isSample = signal(this.savedGuest?.isSample ?? false);
  /** true while there's no telling yet whether the portfolio is empty */
  isAccountLoading = signal(this.savedGuest === null);
  /** The sample is bought at real prices, so it can't be made without them */
  sampleFailed = signal(false);
  /** The database keeps the balance of a signed-in account; everyone else's is worked out from their trades. */
  private savedBalance = signal<{ cash: number; positions: Position[] } | null>(null);
  private balance = computed(() => this.savedBalance.value ?? settle(this.trades.value));
  cash = computed(() => this.balance.value.cash);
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
    this.viewMode.value = "chart";
    if (this.selectedSymbol.value === symbol) return;
    this.selectedSymbol.value = symbol;
    if (symbol !== symbolInAddress()) history.pushState(null, "", symbol ? `#/${symbol}` : location.pathname + location.search);
  }

  private async openFromAddress() {
    const symbol = symbolInAddress();
    if (!symbol) {
      this.selectedSymbol.value = null;
      return;
    }
    if (!this.stocks.value.some((stock) => stock.symbol === symbol)) {
      // A shared link can name any stock, or none at all
      const stock = stockFromSymbol(symbol);
      if (!(await fetchQuotes([stock]))[symbol]) return this.showToast(`${symbol} wasn’t found.`);
      this.addStock(stock);
    }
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
    const listed = new Set(this.stocks.value.map((stock) => stock.symbol));
    const missing = this.positions.value.filter((position) => !listed.has(position.symbol)).map((position) => stockFromSymbol(position.symbol));
    if (missing.length === 0) return;
    this.stocks.value = [...this.stocks.value, ...missing];
    void this.syncNew(missing);
  }

  // --- The paper-trading account ---

  private async loadGuest() {
    this.savedBalance.value = null;
    const saved = read<GuestAccount>(GUEST_KEY);
    if (saved) {
      this.trades.value = saved.trades;
      this.isSample.value = saved.isSample;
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
    this.trades.value = trades ?? [];
    this.isSample.value = trades !== null;
    this.sampleFailed.value = trades === null;
    this.isAccountLoading.value = false;
    if (trades) this.saveGuest();
    this.listHoldings();
  }

  startFresh() {
    this.trades.value = [];
    this.isSample.value = false;
    this.sampleFailed.value = false;
    this.saveGuest();
  }

  private saveGuest() {
    write(GUEST_KEY, { trades: this.trades.value, isSample: this.isSample.value } satisfies GuestAccount);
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
    const [profile, positions, transactions] = await Promise.all([
      supabase.from("profiles").select("cash_balance").eq("id", id).single(),
      supabase.from("positions").select("symbol, quantity, average_cost").eq("user_id", id),
      supabase.from("transactions").select("*").eq("user_id", id).order("created_at", { ascending: true }),
    ]);
    if (this.user.value?.id !== id) return;
    if (profile.error || positions.error || transactions.error) {
      this.showToast("Your portfolio couldn’t be loaded. Refresh to try again.");
    }
    this.isSample.value = false;
    this.trades.value = (transactions.data ?? []).map((row) => ({ ...row, quantity: Number(row.quantity), price: Number(row.price) }) as Trade);
    this.savedBalance.value = {
      cash: Number(profile.data?.cash_balance ?? STARTING_CASH_CAD),
      positions: (positions.data ?? [])
        .map((row) => ({ symbol: row.symbol, quantity: Number(row.quantity), average_cost: Number(row.average_cost) }))
        .filter((position) => position.quantity > 0),
    };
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
    this.stocks.value = [...saved, ...unsaved].map((symbol) => known.get(symbol) ?? stockFromSymbol(symbol));
    void this.syncNew(this.stocks.value);
  }

  /** A stock's price per share in CAD, rounded the way the account stores it, or null before there is one. */
  priceInCad(stock: Stock): number | null {
    if (stock.synced === false) return null;
    if (getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency) === "CAD") return roundCents(stock.price);
    return this.usdToCad.value === null ? null : roundCents(stock.price * this.usdToCad.value);
  }

  /** Buys or sells at the current price. Returns what went wrong, or null. */
  async placeTrade(stock: Stock, trade_type: Trade["trade_type"], quantity: number): Promise<string | null> {
    const price = this.priceInCad(stock);
    if (price === null) return "There’s no price for this stock yet.";
    const order = { symbol: stock.symbol, trade_type, quantity, price };

    if (this.user.value) {
      // A database trigger settles the order, and refuses one the account can't cover
      const { error } = await supabase.from("transactions").insert({ user_id: this.user.value.id, ...order });
      if (error) return error.message;
      await this.loadAccountTrades();
    } else {
      const problem = tradeProblem(this.trades.value, order);
      if (problem) return problem;
      this.trades.value = [...this.trades.value, { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...order }];
      this.saveGuest();
    }
    this.listHoldings();
    this.showToast(`${trade_type === "BUY" ? "Bought" : "Sold"} ${quantity} ${quantity === 1 ? "share" : "shares"} of ${stock.symbol}.`);
    return null;
  }
}

export const store = new StockStore();
