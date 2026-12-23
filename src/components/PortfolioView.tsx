// The home screen: what the portfolio did, and why.
import { signal } from "@preact/signals";
import { explainPortfolio, formatPart } from "../explainMove";
import { companyName, formatPrice } from "../format";
import { dayOfTrade, settle } from "../ledger";
import { portfolioMoves, refreshPortfolio, type PortfolioMoves } from "../portfolio";
import { addParts, chanceOf, totalOf } from "../portfolioMove";
import { formatYahooSymbol, tradingDay } from "../services/yahooFinance";
import { store } from "../state";
import { Breakdown, type BreakdownRow } from "./Breakdown";
import { Exposure } from "./Exposure";
import { Headlines } from "./Headlines";
import { HowItWorks } from "./HowItWorks";
import { toHash } from "../shared";
import { dayLabel, PortfolioChart } from "./PortfolioChart";
import { shareCount, TradeHistory } from "./TradeHistory";
import { btn, label, segment, segmented, size } from "./ui";

type Period = "day" | "month" | "all";
const PERIODS: { id: Period; name: string }[] = [
  { id: "day", name: "Latest day" },
  { id: "month", name: "Month" },
  { id: "all", name: "Since start" },
];

const MONTH_DAYS = 21;
/** Kept here so it outlasts the loading screen after a trade or a change of currency */
const chosenPeriod = signal<Period | null>(null);

const signed = (amount: number) => `${amount >= 0 ? "+" : "−"}${formatPrice(Math.abs(amount))}`;

export function PortfolioView() {
  const moves = store.sampleFailed.value ? "failed" : portfolioMoves.value;
  const isEmpty = moves !== "failed" && !store.isAccountLoading.value && store.trades.value.length === 0;

  return (
    <div class="h-full overflow-y-auto">
      <div class="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        {store.user.value && (
          <div class={`${segmented} mb-5 w-fit`} role="group" aria-label="Portfolio">
            {[false, true].map((showsLocal) => (
              <button
                key={String(showsLocal)}
                type="button"
                aria-pressed={store.showsLocal.value === showsLocal}
                onClick={() => store.showsLocal.value !== showsLocal && void store.switchPortfolio(showsLocal)}
                class={`${segment(store.showsLocal.value === showsLocal)} h-7`}
              >
                {showsLocal ? "This browser" : "Your account"}
              </button>
            ))}
          </div>
        )}
        {isEmpty ? (
          <EmptyPortfolio />
        ) : moves === "failed" ? (
          <div role="alert">
            <h2 class="text-xl font-semibold text-ink">Your portfolio couldn’t be loaded</h2>
            <p class="mt-1.5 text-sm text-ink-muted">Yahoo Finance didn’t send every price it needs.</p>
            <button type="button" onClick={() => void (store.sampleFailed.value ? store.loadSample() : refreshPortfolio())} class={`${btn.secondary} ${size.md} mt-4`}>
              Try again
            </button>
          </div>
        ) : moves === null ? (
          <div aria-label="Loading your portfolio" class="animate-pulse space-y-5">
            <div class="h-9 w-48 rounded bg-surface" />
            <div class="h-5 w-full max-w-lg rounded bg-surface" />
            <div class="h-28 rounded bg-surface" />
            <div class="h-52 rounded bg-surface" />
          </div>
        ) : (
          <Portfolio moves={moves} />
        )}
      </div>
    </div>
  );
}

function EmptyPortfolio() {
  return (
    <div class="max-w-lg">
      <h2 class="text-xl font-semibold text-ink">See what your picks are really doing</h2>
      <p class="mt-1.5 text-sm text-ink-muted">
        {store.inAccount.value
          ? "You have $100,000 to practise with. Find a stock and choose Trade."
          : "Import the trades you’ve really made, or practise with $100,000: find a stock, choose Trade, and pick today or any past date."}
      </p>
      <div class="mt-5 flex flex-wrap gap-2">
        {!store.inAccount.value && (
          <button type="button" onClick={() => (store.isImportOpen.value = true)} class={`${btn.primary} ${size.md}`}>
            Import trades
          </button>
        )}
        <button type="button" onClick={focusSearch} class={`${store.inAccount.value ? btn.primary : btn.secondary} ${size.md}`}>
          Find a stock
        </button>
        {!store.inAccount.value && (
          <button type="button" onClick={() => void store.showSample()} class={`${btn.secondary} ${size.md}`}>
            Show the sample
          </button>
        )}
      </div>
    </div>
  );
}

export function focusSearch() {
  const search = () => document.getElementById("stock-search");
  if (search()?.offsetParent) return search()!.focus();
  // Phones show the list as its own screen, which has to appear first
  store.open(null);
  store.isListOpen.value = true;
  setTimeout(() => search()?.focus());
}

function Portfolio({ moves }: { moves: PortfolioMoves }) {
  const period = chosenPeriod.value ?? (store.isSample.value ? "all" : "day");
  const { dates, values, yardstick, yardstickName, holdings } = moves;

  const last = dates.length - 1;
  // The day the period is measured from; -1 is the cash before the first trade
  const startIndex = period === "all" ? -1 : Math.max(-1, last - (period === "day" ? 1 : MONTH_DAYS));
  const startDate = startIndex < 0 ? "" : dates[startIndex];
  const start = store.startingCash.value;
  const before = startIndex < 0 ? start : values[startIndex];
  const total = values[last] - before;

  const rows = holdings
    .map(({ stock, history }) => {
      const days = history.filter((day) => day.date > startDate);
      const parts = addParts(days);
      const latest = history[history.length - 1];
      const openedWith = history.reduce((worth, day) => (day.date <= startDate ? day.worth : worth), 0);
      const bought = store.trades.value.reduce(
        (sum, trade) => (trade.symbol === stock.symbol && trade.trade_type === "BUY" && dayOfTrade(trade) > startDate ? sum + trade.quantity * trade.price : sum),
        0,
      );
      return { invested: openedWith + bought, stock, days, parts, total: totalOf(parts), worth: latest.worth, latest };
    })
    .filter((row) => row.worth > 0 || Math.abs(row.total) > 0.005)
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  const parts = addParts(rows.map((row) => row.parts));

  const isToday = dates[last] === tradingDay(Date.now() / 1000);
  const when = period === "day" ? (isToday ? "today" : `on ${dayLabel(dates[last])}`) : period === "month" ? "over the past month" : `since ${dayLabel(dates[0])}`;
  const versus = yardstick.length > 0 ? total - (yardstick[last] - (startIndex < 0 ? start : yardstick[startIndex])) : null;

  const otherCurrency = store.currency.value === "CAD" ? "US dollar" : "Canadian dollar";
  const breakdown: BreakdownRow[] = [
    { name: "The market", part: parts.market, cause: "market" },
    { name: "Sectors", part: parts.sector, cause: "sector" },
    { name: "The companies themselves", part: parts.own, cause: "company" },
    { name: otherCurrency, part: parts.currency },
    { name: "Timing of trades", part: parts.timing },
  ];
  // Exchange rates and timing only show when they mattered
  const shownParts = breakdown.filter((row) => row.cause || Math.abs(row.part) >= 0.5);

  const unusual = rows.filter((row) => row.worth > 0 && row.latest.date === dates[last] && row.latest.strays >= 2).slice(0, 3);
  const chance = last - startIndex >= MONTH_DAYS ? chanceOf(rows.flatMap((row) => row.days)) : null;
  const chartFrom = period === "month" ? Math.max(0, startIndex) : 0;

  const copyLink = async () => {
    const share = (amount: number) => amount / before;
    const hash = toHash({
      from: dates[startIndex + 1],
      to: dates[last],
      parts: { market: share(parts.market), sector: share(parts.sector), own: share(parts.own), currency: share(parts.currency), timing: share(parts.timing) },
      versus: versus && share(versus),
      chance,
      yardstick: yardstickName.replace(".TO", ""),
      currency: store.currency.value,
      isSample: store.isSample.value,
    });
    try {
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}${hash}`);
      store.showToast("Link copied. It shows percentages only, not amounts or stocks.");
    } catch {
      store.showToast("The link couldn’t be copied.");
    }
  };

  return (
    <>
      {store.isSample.value && (
        <div class="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-line bg-surface px-4 py-2.5">
          <p class="text-sm text-ink-muted">
            <span class="font-medium text-ink">This is a sample portfolio</span>, bought at real prices on {dayLabel(dates[0])}.
          </p>
          <div class="flex gap-2">
            <button type="button" onClick={() => store.startFresh()} class={`${btn.ghost} ${size.sm}`}>
              Start empty
            </button>
            <button type="button" onClick={() => (store.isImportOpen.value = true)} class={`${btn.secondary} ${size.sm}`}>
              Import my trades
            </button>
          </div>
        </div>
      )}

      <header class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 class={label}>{store.isSample.value ? "Sample portfolio" : "Your portfolio"}</h2>
          <div class="mt-1 text-3xl font-semibold tracking-[-0.02em] tabular-nums text-ink">{formatPrice(values[last])}</div>
        </div>
        <div class="flex flex-wrap gap-2">
          <div class={segmented} role="group" aria-label="Period">
            {PERIODS.map(({ id, name }) => (
              <button key={id} type="button" aria-pressed={period === id} onClick={() => (chosenPeriod.value = id)} class={`${segment(period === id)} h-7`}>
                {name}
              </button>
            ))}
          </div>
          <div class={segmented} role="group" aria-label="Currency">
            {(["CAD", "USD"] as const).map((currency) => (
              <button
                key={currency}
                type="button"
                aria-pressed={store.displayCurrency.value === currency}
                onClick={() => (store.displayCurrency.value = currency)}
                class={`${segment(store.displayCurrency.value === currency)} h-7`}
              >
                {currency}
              </button>
            ))}
          </div>
        </div>
      </header>

      <section aria-label="Why it moved" class="mt-5">
        <p class="text-lg leading-snug font-medium text-balance text-ink" aria-live="polite">
          {explainPortfolio(parts, before, when, formatPrice, `the ${otherCurrency}`)}
        </p>
        {versus !== null && Math.abs(versus) >= 1 && (
          <p class="mt-1 text-sm text-ink-muted">
            {formatPrice(Math.abs(versus))} {versus > 0 ? "better" : "worse"} than the same money in {yardstickName}, one fund that holds the whole world’s stocks.
          </p>
        )}
        <div class="mt-5">
          <Breakdown rows={shownParts} format={signed} />
        </div>
        {chance !== null && Math.abs(parts.own) >= 1 && (
          <p class="mt-5 max-w-prose text-sm leading-relaxed text-ink-muted">
            <strong class="font-semibold text-ink">{chance < 0.05 ? "Hard to put down to luck." : parts.own < 0 ? "Could just be bad luck." : chance < 0.2 ? "Promising, but could be luck." : "Too early to call it skill."}</strong>{" "}
            The companies you picked {parts.own > 0 ? "added" : "cost you"} {formatPrice(Math.abs(parts.own))} beyond their markets and sectors. Chance alone would move them that far{" "}
            {chance < 0.01 ? "less than 1%" : `about ${Math.round(chance * 100)}%`} of the time.
          </p>
        )}
        <button type="button" onClick={() => void copyLink()} class={`${btn.secondary} ${size.sm} mt-4`}>
          Share without amounts
        </button>
        <HowItWorks showsLuck={chance !== null} />
      </section>

      {unusual.length > 0 && (
        <section aria-labelledby="unusual-heading" class="mt-8">
          <h3 id="unusual-heading" class="text-sm font-semibold text-ink">
            Not just the market
          </h3>
          <ul class="mt-2 divide-y divide-line border-y border-line">
            {unusual.map(({ stock, latest }) => (
              <li key={stock.symbol} class="py-3">
                <p class="text-sm text-ink-muted">
                  <button type="button" onClick={() => store.open(stock.symbol)} class="font-medium text-ink underline decoration-ink-faint underline-offset-[3px] hover:decoration-ink">
                    {companyName(stock.name)}
                  </button>{" "}
                  moved {signed(latest.own)} on its own, about {Math.round(latest.strays)} times its usual day.
                </p>
                <div class="mt-1.5">
                  <Headlines yahooSymbol={formatYahooSymbol(stock.symbol, stock.sector, stock.currency)} company={companyName(stock.name)} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {dates.length > 2 && (
        <section aria-label="Value over time" class="mt-8">
          <PortfolioChart dates={dates.slice(chartFrom)} values={values.slice(chartFrom)} yardstick={yardstick.slice(chartFrom)} yardstickName={yardstickName} money={formatPrice} />
        </section>
      )}

      <Exposure holdings={holdings} />
      <Holdings rows={rows} accountValue={values[last]} otherCurrency={otherCurrency} />
      <TradeHistory holdings={holdings} />
      {!store.inAccount.value && !store.isSample.value && (
        <div class="mt-6 flex flex-wrap gap-2">
          <button type="button" onClick={() => (store.isImportOpen.value = true)} class={`${btn.secondary} ${size.sm}`}>
            Import trades
          </button>
          <button type="button" onClick={() => store.startFresh()} class={`${btn.ghost} ${size.sm}`}>
            Start empty
          </button>
          <button type="button" onClick={() => void store.showSample()} class={`${btn.ghost} ${size.sm}`}>
            Show the sample
          </button>
        </div>
      )}
    </>
  );
}

type HoldingRow = { stock: PortfolioMoves["holdings"][number]["stock"]; parts: ReturnType<typeof addParts>; total: number; worth: number; invested: number };

function Holdings({ rows, accountValue, otherCurrency }: { rows: HoldingRow[]; accountValue: number; otherCurrency: string }) {
  const quantities = new Map(store.positions.value.map((position) => [position.symbol, position.quantity]));
  const cell = "py-2.5 pl-4 text-right tabular-nums";
  const hasCurrency = rows.some((row) => Math.abs(row.parts.currency) >= 0.5);
  const amount = (value: number) => <span class={Math.abs(value) < 0.5 ? "text-ink-subtle" : value > 0 ? "text-up" : "text-down"}>{Math.abs(value) < 0.5 ? "—" : signed(value)}</span>;
  return (
    <section aria-labelledby="holdings-heading" class="mt-8">
      <h3 id="holdings-heading" class="text-sm font-semibold text-ink">
        Holdings
      </h3>
      <table class="mt-2 w-full text-sm">
        <thead>
          <tr class={`${label} border-b border-line`}>
            <th scope="col" class="py-2 text-left font-medium">Stock</th>
            <th scope="col" class="py-2 pl-4 text-right font-medium">Worth</th>
            <th scope="col" class="py-2 pl-4 text-right font-medium">Change</th>
            <th scope="col" class="hidden py-2 pl-4 text-right font-medium lg:table-cell">Market</th>
            <th scope="col" class="hidden py-2 pl-4 text-right font-medium lg:table-cell">Sector</th>
            <th scope="col" class="hidden py-2 pl-4 text-right font-medium sm:table-cell">Itself</th>
            {hasCurrency && <th scope="col" class="hidden py-2 pl-4 text-right font-medium lg:table-cell">{otherCurrency}</th>}
          </tr>
        </thead>
        <tbody class="divide-y divide-line">
          {rows.map(({ stock, parts, total, worth, invested }) => (
            <tr key={stock.symbol} class="cursor-pointer transition-colors hover:bg-raised" onClick={() => store.open(stock.symbol)}>
              <th scope="row" class="max-w-40 py-2.5 text-left font-normal">
                <button type="button" class="block w-full text-left">
                  <span class="font-semibold text-ink">{stock.symbol}</span>
                  <span class="block truncate text-xs text-ink-muted">
                    {quantities.has(stock.symbol) ? `${shareCount(quantities.get(stock.symbol)!)} shares` : "Sold"}
                  </span>
                </button>
              </th>
              <td class={`${cell} text-ink`}>
                {formatPrice(worth)}
                <span class="block text-xs text-ink-subtle">{((worth / accountValue) * 100).toFixed(0)}%</span>
              </td>
              <td class={`${cell} font-medium`}>
                {amount(total)}
                <span class="block text-xs font-normal text-ink-subtle">{invested > 0 ? formatPart(total / invested) : ""}</span>
              </td>
              <td class={`${cell} hidden lg:table-cell`}>{amount(parts.market)}</td>
              <td class={`${cell} hidden lg:table-cell`}>{amount(parts.sector)}</td>
              <td class={`${cell} hidden sm:table-cell`}>{amount(parts.own)}</td>
              {hasCurrency && <td class={`${cell} hidden lg:table-cell`}>{amount(parts.currency)}</td>}
            </tr>
          ))}
          <tr>
            <th scope="row" class="py-2.5 text-left font-normal text-ink-muted">Cash</th>
            <td class={`${cell} text-ink`}>{formatPrice(store.cash.value)}</td>
            <td colSpan={5} />
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/** The account's value from the last known prices, for places that can't wait for the full history. */
export function accountValue(): number | null {
  const moves = portfolioMoves.value;
  if (moves && moves !== "failed" && !store.sampleFailed.value) return moves.values[moves.values.length - 1] ?? settle([], store.startingCash.value).cash;
  return null;
}
