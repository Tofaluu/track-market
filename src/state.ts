// The app's state: the watchlist, the paper-trading account and what's on screen.
import { computed, effect, signal } from "@preact/signals";
import type { User } from "@supabase/supabase-js";
import { MAX_STOCKS } from "./constants";
import type { DailyClose } from "./attribution";
import { localCurrency, ratesBetween, tradesIn } from "./currency";
import type { PastPrice } from "./importTrades";
import { isHindsight, adjustForSplits, dayOfTrade, inOrder, depositsFor, lowestCash, roundPrice, settle, signedShares, STARTING_CASH, tradeProblem, type Payment, type Trade } from "./ledger";
import { isMarketOpen } from "./marketHours";
import { buildSampleTrades, sampleSymbols } from "./samplePortfolio";
import { supabase } from "./services/supabase";
import { appSymbol, fetchDailyCloses, fetchQuotes, formatYahooSymbol, searchListings, type Listing, type Quote, type StockSplit, type Timeframe } from "./services/yahooFinance";
import { lookup } from "./portfolioMove";
import { fromHash, type SharedMove } from "./shared";
import { GONE, isGone, getStockExpectedCurrency, type Currency, type Stock } from "./stocks";
import { newStock, stockFromSymbol } from "./tickerDatabase";

type Toast = { message: string; undo?: () => void };

const WATCHLIST_KEY = "marketpulse_watchlist_v3";
const STARTER_KEY = "marketpulse_starter_untouched";
const UI_KEY = "marketpulse_ui_state";
/** What was looked up about each stock ever traded, so its sector outlasts its place on the watchlist */
const KNOWN_KEY = "marketpulse_known_stocks";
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
export const starterSymbols = (currency: Currency) => [...sampleSymbols(currency), "MSFT", "GOOGL"];

/** `isFunded` accounts begin with nothing, and money goes in on the days it was needed. */
type Cash = { amount: number; currency: Currency; isFunded?: boolean };
type GuestAccount = { trades: Trade[]; isSample: boolean; cash: Cash; /** Companies an import had to leave out */ missing?: string[] };
const CASH_IN_CAD: Cash = { amount: STARTING_CASH, currency: "CAD" };

export type DateRange = { from: string; to: string };

/** The stock in the address bar, by its Yahoo symbol, and the stretch of its chart if there is one: trackmarket.dev/#/NVDA/2026-10-14/2026-11-19 */
function readAddress(): { symbol: string; range: DateRange | null } | null {
  if (typeof location === "undefined") return null;
  const match = /^#\/([A-Z0-9.^-]{1,12})(?:\/(\d{4}-\d\d-\d\d)\/(\d{4}-\d\d-\d\d))?$/i.exec(location.hash);
  if (!match) return null;
  const named = match[1].toUpperCase();
  return { symbol: appSymbol(named, /\.(TO|V|NE|CN)$/.test(named)), range: match[2] < match[3] ? { from: match[2], to: match[3] } : null };
}

export const linkTo = (symbol: string, range: DateRange) => `${location.origin}${location.pathname}#/${formatYahooSymbol(symbol)}/${range.from}/${range.to}`;

/** A stock from its symbol. One outside the built-in directory is looked up, as its sector decides how its moves split. */
async function findStock(symbol: string): Promise<Stock> {
  const known = stockFromSymbol(symbol);
  if (known.sector) return known;
  const listing = (await searchListings(formatYahooSymbol(symbol)))?.find((found) => found.symbol === symbol);
  return listing ? newStock(listing) : known;
}

class StockStore {
  private savedUi = read<{ displayCurrency?: Currency }>(UI_KEY);
  private savedStocks = read<Stock[]>(WATCHLIST_KEY);
  private savedGuest = read<GuestAccount>(GUEST_KEY);

  stocks = signal<Stock[]>(Array.isArray(this.savedStocks) ? this.savedStocks : starterSymbols(this.savedUi?.displayCurrency ?? localCurrency()).map(stockFromSymbol));
  /** Someone else's portfolio, when a link to one was opened */
  shared = signal<SharedMove | null>(null);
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
  /** Ten years of exchange rates, replaced once a day rather than with every quote */
  rates = signal<DailyClose[]>([]);

  user = signal<User | null>(null);
  /** Signed in, but looking at the portfolio kept in this browser */
  showsLocal = signal(false);
  ownsAccount = computed(() => this.user.value !== null && !this.showsLocal.value);
  /** Whether the database has the `portfolios` table, which keeps everything the browser does */
  private isSynced = signal(false);
  /** Whether the portfolio on screen is one of the older accounts, which can only be changed by trading now */
  inAccount = computed(() => this.ownsAccount.value && !this.isSynced.value);
  isAuthModalOpen = signal(false);
  isPasswordRecovery = signal(false);
  isTradeModalOpen = signal(false);
  isImportOpen = signal(false);
  displayCurrency = signal<Currency>(this.savedUi?.displayCurrency ?? localCurrency());
  toast = signal<Toast | null>(null);

  /** As they were made, in the shares of the day */
  private rawTrades = signal<Trade[]>(this.savedGuest?.trades ?? []);
  splits = signal<Record<string, StockSplit[]>>({});
  /** Restated in today's shares, so they line up with today's prices */
  private adjustedTrades = computed(() => adjustForSplits(this.rawTrades.value, this.splits.value));
  /** The currency the account is shown in. Every amount below is in it, unless it says home. */
  currency = computed<Currency>(() => (this.rates.value.length > 0 ? this.displayCurrency.value : "CAD"));
  private inCurrency = (currency: Currency, trades: Trade[]) => tradesIn(currency, trades, currency === "CAD" ? [] : this.rates.value);
  trades = computed(() => this.inCurrency(this.currency.value, this.adjustedTrades.value));
  private startedWith = signal<Cash>(this.savedGuest?.cash ?? CASH_IN_CAD);
  /** The currency the cash is kept in. Showing the account in the other one changes no amount in this one. */
  home = computed<Currency>(() => (this.rates.value.length > 0 ? this.startedWith.value.currency : "CAD"));
  homeTrades = computed(() => this.inCurrency(this.home.value, this.adjustedTrades.value));
  homeStart = computed(() => (this.startedWith.value.isFunded ? 0 : this.startedWith.value.amount));
  /** From the home currency to the one on screen */
  private rateOn = computed(() => {
    const rates = ratesBetween(this.home.value, this.currency.value, this.rates.value);
    return rates ? lookup(rates) : () => 1;
  });
  startingCash = computed(() => this.homeStart.value * this.rateOn.value(this.trades.value.length > 0 ? dayOfTrade(inOrder(this.trades.value)[0]) : "9999-12-31"));
  isFunded = computed(() => this.startedWith.value.isFunded === true);
  /** Worked out with the rest of the portfolio, so they only count for the trades they were worked out from */
  dividends = signal<{ trades: Trade[]; paidAtHome: Payment[] }>({ trades: [], paidAtHome: [] });
  private paidAtHome = computed(() => (this.dividends.value.trades === this.trades.value ? this.dividends.value.paidAtHome : []));
  /** What someone put in beyond the starting cash */
  homeDeposits = computed(() => (this.isFunded.value ? depositsFor(this.homeTrades.value, this.paidAtHome.value) : []));
  deposits = computed(() => this.homeDeposits.value.map(({ date, amount }) => ({ date, amount: amount * this.rateOn.value(date) })));
  missing = signal<string[]>(this.savedGuest?.missing ?? []);
  isSample = signal(this.savedGuest?.isSample ?? false);
  /** true while there's no telling yet whether the portfolio is empty */
  isAccountLoading = signal(this.savedGuest === null);
  /** The sample is bought at real prices, so it can't be made without them */
  sampleFailed = signal(false);
  /** The database didn't answer, which must not look like an empty account */
  accountFailed = signal(false);
  /** The database keeps the cash of a signed-in account; everyone else's is worked out from their trades. */
  private accountCash = signal<number | null>(null);
  private homeBalance = computed(() => settle(this.homeTrades.value, [...this.homeDeposits.value, ...this.paidAtHome.value].reduce((sum, payment) => sum + payment.amount, this.homeStart.value)));
  cash = computed(() => (this.accountCash.value ?? this.homeBalance.value.cash) * this.rateOn.value("9999-12-31"));
  positions = computed(() => this.homeBalance.value.positions);

  /** A stock opened from a link, which only joins the watchlist when asked to */
  private visiting = signal<Stock | null>(null);
  selectedStock = computed(() => [...this.stocks.value, this.visiting.value].find((stock) => stock?.symbol === this.selectedSymbol.value) ?? null);
  isListed = (symbol: string) => this.stocks.value.some((stock) => stock.symbol === symbol);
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
    void this.fillSectors();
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
      this.showsLocal.value = false;
      // Supabase calls made inside this callback would wait on it forever
      setTimeout(() => void (id ? this.loadAccount() : this.loadGuest()));
    });
  }

  // --- What's on screen ---

  open(symbol: string | null) {
    this.isListOpen.value = false;
    if (this.selectedSymbol.value === symbol && !this.shared.value) return;
    const wasShared = this.shared.value !== null;
    this.shared.value = null;
    this.selectedSymbol.value = symbol;
    if (wasShared || symbol !== (readAddress()?.symbol ?? null)) history.pushState(null, "", symbol ? `#/${formatYahooSymbol(symbol)}` : location.pathname + location.search);
  }

  private async openFromAddress() {
    this.shared.value = fromHash(location.hash);
    const address = readAddress();
    if (!address) {
      this.selectedSymbol.value = null;
      return;
    }
    let { symbol } = address;
    const { range } = address;
    if (!this.isListed(symbol) && this.visiting.value?.symbol !== symbol) {
      // A link can name any stock, or none at all. One typed by hand can leave out the ".TO".
      let stock = await findStock(symbol);
      if (!stock.sector && symbol.endsWith(".US")) stock = await findStock(symbol.slice(0, -3));
      if (!stock.sector) {
        const wasAnswered = (await searchListings(formatYahooSymbol(symbol))) !== null;
        const { value: shown } = this.selectedSymbol;
        history.replaceState(null, "", shown ? `#/${formatYahooSymbol(shown)}` : location.pathname + location.search);
        return this.showToast(wasAnswered ? `${symbol} isn’t a US or Canadian stock TrackMarket can find.` : `Yahoo Finance didn’t answer, so ${symbol} couldn’t be opened. Try again in a minute.`);
      }
      symbol = stock.symbol;
      if (!this.isListed(symbol)) {
        this.visiting.value = stock;
        void this.syncNew([stock]);
      }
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
    const update = (stock: Stock) => {
      const quote = quotes[stock.symbol];
      if (!quote) return stock;
      const name = stock.name === stock.symbol && quote.name ? quote.name : stock.name;
      // Rows whose quote didn't move keep their object, so they skip re-rendering
      if (stock.synced !== false && stock.price === quote.price && stock.change === quote.change && stock.name === name) return stock;
      changed = true;
      const { price, change, percentChange } = quote;
      return { ...stock, name, price, change, percentChange, currency: quote.currency ?? stock.currency, synced: true };
    };
    const next = this.stocks.value.map(update);
    if (changed) this.stocks.value = next;
    if (this.visiting.value) this.visiting.value = update(this.visiting.value);
  }

  async syncQuotes(): Promise<void> {
    if (this.isSyncing.value || this.stocks.value.length === 0) return;
    this.isSyncing.value = true;
    const [quotes, rates] = await Promise.all([fetchQuotes(this.visiting.value ? [...this.stocks.value, this.visiting.value] : this.stocks.value), fetchDailyCloses("USDCAD=X", "10y")]);
    this.applyQuotes(quotes);
    if (rates.length > 0) {
      const latest = rates[rates.length - 1];
      this.usdToCad.value = latest.close;
      if (latest.date !== this.rates.value[this.rates.value.length - 1]?.date) this.rates.value = rates;
    }
    this.syncFailed.value = Object.keys(quotes).length === 0 || this.rates.value.length === 0;
    this.isSyncing.value = false;
    if (this.syncFailed.value) return;
    this.lastQuotesAt.value = new Date();
    if (this.sampleFailed.value && !this.ownsAccount.value) void this.loadSample();
  }

  /** One saved while Yahoo left its sector out would count what its sector did as the company's own. */
  private async fillSectors() {
    const blank = this.stocks.peek().filter((stock) => !stock.sector);
    const found = new Map(await Promise.all(blank.map(async ({ symbol }) => [symbol, (await findStock(symbol)).sector] as const)));
    if ([...found.values()].some(Boolean)) this.stocks.value = this.stocks.value.map((stock) => (found.get(stock.symbol) ? { ...stock, sector: found.get(stock.symbol)! } : stock));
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

  /** Keeps the stock a link opened. */
  addVisiting() {
    const stock = this.visiting.value;
    if (!stock || this.isListed(stock.symbol)) return;
    if (!this.canAdd.value) return this.showToast(`Your watchlist is full (${MAX_STOCKS} stocks).`);
    this.addStock(stock);
    this.showToast(`Added ${stock.symbol}.`);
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

  private known = read<Record<string, Stock>>(KNOWN_KEY) ?? {};
  /** A stock that was traded, whether or not it's still on the watchlist. */
  async stockOf(symbol: string): Promise<Stock> {
    if (isGone(symbol)) return newStock({ symbol, name: symbol.slice(0, -GONE.length), sector: "" });
    const listed = this.stocks.peek().find((stock) => stock.symbol === symbol);
    const stock = [listed, this.known[symbol]].find((stock) => stock?.sector) ?? (await findStock(symbol));
    if (stock.sector && !this.known[symbol]) write(KNOWN_KEY, (this.known = { ...this.known, [symbol]: { ...stock, synced: false } }));
    return stock;
  }

  /** Everything owned stays on the watchlist, which is where its price comes from. */
  private listHoldings() {
    return this.listStocks(this.positions.value.map((position) => position.symbol));
  }

  private async listStocks(symbols: string[]) {
    const isListed = (symbol: string) => this.stocks.value.some((stock) => stock.symbol === symbol);
    const found = await Promise.all([...new Set(symbols)].filter((symbol) => !isListed(symbol) && !isGone(symbol)).map(findStock));
    const missing = found.filter((stock) => !isListed(stock.symbol));
    if (missing.length === 0) return;
    this.stocks.value = [...this.stocks.value, ...missing];
    void this.syncNew(missing);
  }

  // --- The paper-trading account ---

  private async loadGuest() {
    this.accountCash.value = null;
    this.accountFailed.value = false;
    const saved = read<GuestAccount>(GUEST_KEY);
    if (saved) {
      this.showGuest(saved);
      this.isAccountLoading.value = false;
      this.listHoldings();
    } else {
      await this.loadSample();
    }
  }

  /** Switches a signed-in visitor between their account's portfolio and the one in this browser. */
  async switchPortfolio(showsLocal: boolean) {
    this.showsLocal.value = showsLocal;
    this.isAccountLoading.value = true;
    if (showsLocal) return this.loadGuest();
    this.sampleFailed.value = false;
    // Reading before the last change is saved would bring back the portfolio without it
    await this.saving;
    await this.loadAccountTrades();
    this.isAccountLoading.value = false;
    void this.listHoldings();
  }

  async loadSample() {
    this.isAccountLoading.value = true;
    const currency = this.displayCurrency.value;
    const wasSignedIn = this.ownsAccount.value;
    const trades = await buildSampleTrades(currency);
    // Signed in while the sample was loading
    if (this.ownsAccount.value !== wasSignedIn) return;
    this.showGuest({ trades: trades ?? [], isSample: trades !== null, cash: { amount: STARTING_CASH, currency } });
    this.sampleFailed.value = trades === null;
    this.isAccountLoading.value = false;
    if (trades) this.saveGuest();
    this.listHoldings();
  }

  startFresh() {
    this.replaceGuest({ trades: [], isSample: false, cash: { amount: STARTING_CASH, currency: this.currency.value } }, "Started an empty portfolio.");
  }

  async showSample() {
    const before = this.guestAccount();
    await this.loadSample();
    if (this.sampleFailed.value) return this.restore(before);
    this.showToast("Showing the sample.", before.trades.length > 0 ? () => this.restore(before) : undefined);
  }

  /** Takes back a trade, unless later ones depend on it. */
  removeTrade(id: string) {
    const removed = this.adjustedTrades.value.find((trade) => trade.id === id);
    if (!removed) return;
    const left = this.adjustedTrades.value.filter((trade) => trade !== removed);
    let owned = 0;
    for (const trade of inOrder(left).filter((other) => other.symbol === removed.symbol)) {
      owned += signedShares(trade);
      if (owned < -1e-3) return this.showToast(`You sold some of those ${removed.symbol} shares later. Remove that sale first.`);
    }
    if (!this.isFunded.value && lowestCash(this.inCurrency(this.home.value, left), this.homeStart.value, this.paidAtHome.value) < -0.005) {
      return this.showToast("That sale paid for something you bought later. Remove that first.");
    }
    const before = this.guestAccount();
    this.showGuest({ ...before, trades: before.trades.filter((trade) => trade.id !== id), isSample: false });
    this.saveGuest();
    this.showToast(`Removed your ${removed.symbol} trade.`, () => this.restore(before));
  }

  /** The trades as they were made, in a file this app can read back in. */
  exportTrades(): string {
    const lines = inOrder(this.rawTrades.value).map((trade) => {
      if (isGone(trade.symbol)) return [dayOfTrade(trade), trade.symbol.slice(0, -GONE.length), trade.trade_type === "BUY" ? "Buy" : "Sell", trade.quantity, Number((trade.usd ?? trade.price).toFixed(4)), trade.usd ? "USD" : "CAD"].join(",");
      const stock = this.stocks.value.find(({ symbol }) => symbol === trade.symbol) ?? this.known[trade.symbol] ?? stockFromSymbol(trade.symbol);
      const currency = getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency);
      const price = currency === "CAD" ? trade.price : (trade.usd ?? trade.price / lookup(this.rates.value)(dayOfTrade(trade)));
      return [dayOfTrade(trade), formatYahooSymbol(stock.symbol, stock.sector, stock.currency), trade.trade_type === "BUY" ? "Buy" : "Sell", trade.quantity, Number(price.toFixed(4)), currency].join(",");
    });
    const trades = inOrder(this.rawTrades.value);
    if (!trades.some((trade) => trade.isHindsight)) return ["Date,Symbol,Action,Quantity,Price,Currency", ...lines].join("\n");
    return ["Date,Symbol,Action,Quantity,Price,Currency,Entered later", ...lines.map((line, i) => `${line},${trades[i].isHindsight ? "yes" : ""}`)].join("\n");
  }

  /** The trades as they were made, for a file to be added to */
  ownTrades = computed(() => (this.isSample.value ? [] : this.rawTrades.value));

  /** Takes the whole portfolio as it should be, `added` of its trades being new. */
  async importTrades(imported: Trade[], added: number, adds: boolean, missing: string[]) {
    const kept = new Set(this.rawTrades.value);
    const trades = imported.map((trade): Trade => {
      if (adds && kept.has(trade)) return trade;
      const { created_at, symbol, trade_type, quantity, price, usd, isTransfer, isHindsight } = trade;
      return { id: crypto.randomUUID(), created_at, symbol, trade_type, quantity, price, usd, ...(isTransfer && { isTransfer }), ...(isHindsight && { isHindsight }) };
    });
    const cash = adds ? this.startedWith.value : { amount: 0, currency: this.currency.value, isFunded: true };
    // The starter list is only an example, so it makes way for the real thing
    if (read<boolean>(STARTER_KEY)) {
      const symbols = new Set(trades.map((trade) => trade.symbol));
      this.stocks.value = this.stocks.value.filter((stock) => symbols.has(stock.symbol));
      write(STARTER_KEY, false);
    }
    // Sold stocks need their sector too, to split what they did while they were held
    await this.listStocks(trades.map((trade) => trade.symbol));
    this.replaceGuest({ trades, isSample: false, cash, missing: [...new Set([...(adds ? this.missing.value : []), ...missing])] }, `${adds ? "Added" : "Imported"} ${added} ${added === 1 ? "trade" : "trades"}.`);
  }

  /** Swaps in another portfolio, with a way back to the one it replaces. */
  private replaceGuest(next: GuestAccount, message: string) {
    const before = this.guestAccount();
    this.showGuest(next);
    this.sampleFailed.value = false;
    this.saveGuest();
    this.showToast(message, before.trades.length > 0 ? () => this.restore(before) : undefined);
  }

  private restore(account: GuestAccount) {
    this.sampleFailed.value = false;
    this.showGuest(account);
    this.saveGuest();
    void this.listHoldings();
  }

  private guestAccount = (): GuestAccount => ({ trades: this.rawTrades.value, isSample: this.isSample.value, cash: this.startedWith.value, ...(this.missing.value.length > 0 && { missing: this.missing.value }) });

  private showGuest({ trades, isSample, cash, missing = [] }: GuestAccount) {
    this.missing.value = missing;
    this.rawTrades.value = trades;
    this.isSample.value = isSample;
    this.startedWith.value = cash ?? CASH_IN_CAD;
  }

  private saveGuest() {
    if (this.ownsAccount.value) this.saveAccount();
    else write(GUEST_KEY, this.guestAccount());
  }

  /** Counts the saves, so a stale tab can't overwrite a newer portfolio. 0 is one that was never saved. */
  private accountVersion = 0;
  /** Goes up when a save is refused, so ones made from the same old portfolio are dropped with it */
  private accountReloads = 0;
  private saving = Promise.resolve();
  private saveAccount() {
    const id = this.user.value!.id;
    const data = this.guestAccount();
    const reloads = this.accountReloads;
    this.saving = this.saving.then(async () => {
      if (this.user.value?.id !== id || reloads !== this.accountReloads) return;
      const version = this.accountVersion + 1;
      const table = supabase.from("portfolios");
      const { data: saved, error } = await (version === 1
        ? table.insert({ user_id: id, data, version }).select("version")
        : table.update({ data, version, updated_at: new Date().toISOString() }).eq("user_id", id).eq("version", version - 1).select("version"));
      if (this.user.value?.id !== id) return;
      if (error && error.code !== "23505") return this.showToast("That couldn’t be saved to your account. Your next change will try again.");
      if (!error && saved?.length) {
        this.accountVersion = version;
        return;
      }
      this.accountReloads++;
      if (this.ownsAccount.value) await this.loadAccountTrades();
      this.showToast("Your portfolio changed on another device, so this is the latest one. Make that change again.");
    });
  }

  /** The visitor's own trades in this browser, which a new account can start from. */
  localTrades = () => {
    const saved = read<GuestAccount>(GUEST_KEY);
    return saved && !saved.isSample && saved.trades.length > 0 ? saved : null;
  };
  copyLocalTrades() {
    const saved = this.localTrades();
    if (!saved) return;
    this.showGuest(saved);
    this.saveGuest();
    void this.listHoldings();
    this.showToast("Copied to your account.");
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
    const portfolio = await supabase.from("portfolios").select("data,version").eq("user_id", id).maybeSingle();
    if (this.user.value?.id !== id || !this.ownsAccount.value) return;
    const hasTable = !["PGRST205", "42P01"].includes(portfolio.error?.code ?? "");
    if (portfolio.error && hasTable) {
      this.accountFailed.value = true;
      return;
    }
    if (portfolio.data) {
      this.accountFailed.value = false;
      this.sampleFailed.value = false;
      this.accountCash.value = null;
      this.accountVersion = portfolio.data.version;
      this.isSynced.value = true;
      this.showGuest(portfolio.data.data as GuestAccount);
      return;
    }
    const [profile, transactions] = await Promise.all([
      supabase.from("profiles").select("cash_balance").eq("id", id).single(),
      supabase.from("transactions").select("*").eq("user_id", id).order("created_at", { ascending: true }),
    ]);
    if (this.user.value?.id !== id || !this.ownsAccount.value) return;
    if (profile.error || transactions.error) {
      this.accountFailed.value = true;
      return;
    }
    this.accountFailed.value = false;
    this.sampleFailed.value = false;
    // Trades from before the portfolios table carry over, and are saved there with the next change
    this.accountVersion = 0;
    this.isSynced.value = hasTable;
    const trades = (transactions.data ?? []).map(({ id, created_at, symbol, trade_type, quantity, price }): Trade => ({ id: String(id), created_at, symbol, trade_type, quantity: Number(quantity), price: Number(price) }));
    this.showGuest({ trades, isSample: false, cash: CASH_IN_CAD });
    this.accountCash.value = hasTable ? null : Number(profile.data?.cash_balance ?? STARTING_CASH);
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

  /** A share's price now in both currencies, or null before there is one. */
  priceNow(stock: Stock): { price: number; usd: number } | null {
    const rate = this.usdToCad.value;
    if (stock.synced === false || rate === null) return null;
    const isCad = getStockExpectedCurrency(stock.symbol, stock.sector, stock.currency) === "CAD";
    return isCad ? { price: roundPrice(stock.price), usd: stock.price / rate } : { price: stock.price * rate, usd: stock.price };
  }

  /** Buys or sells now, or on a past day at the price given. Returns what went wrong, or null. */
  async placeTrade(stock: Stock, trade_type: Trade["trade_type"], quantity: number, past?: PastPrice & { splits: StockSplit[] }, reason?: string): Promise<string | null> {
    const paid = past ?? this.priceNow(stock);
    if (paid === null) return "There’s no price for this stock yet.";
    const order = { symbol: stock.symbol, trade_type, quantity, price: paid.price };

    if (this.inAccount.value && this.user.value) {
      // A database trigger settles the order, and refuses one the account can't cover
      const { error } = await supabase.from("transactions").insert({ user_id: this.user.value.id, ...order, price: roundPrice(paid.price) });
      if (error) return error.message;
      await this.loadAccountTrades();
    } else {
      const trade = { id: crypto.randomUUID(), created_at: past ? `${past.date}T20:00:00.000Z` : new Date().toISOString(), ...order, usd: paid.usd, ...(reason && { reason }), ...(past && isHindsight(past.date) && { isHindsight: true }) };
      const [adjusted] = this.inCurrency(this.home.value, adjustForSplits([trade], { [stock.symbol]: past?.splits ?? [] }));
      const problem = tradeProblem(this.homeTrades.value, adjusted, this.isFunded.value ? Infinity : this.homeStart.value, this.paidAtHome.value);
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
