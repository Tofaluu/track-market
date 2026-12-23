// The home screen: what the portfolio did, and why.
import { useState } from "preact/hooks";
import { explainPortfolio, formatPart } from "../explainMove";
import { companyName, formatPrice } from "../format";
import { settle } from "../ledger";
import { portfolioMoves, refreshPortfolio, YARDSTICK, type PortfolioMoves } from "../portfolio";
import { addParts, chanceOf, totalOf } from "../portfolioMove";
import { formatYahooSymbol, tradingDay } from "../services/yahooFinance";
import { store } from "../state";
import { Breakdown } from "./Breakdown";
import { Headlines } from "./Headlines";
import { HowItWorks } from "./HowItWorks";
import { dayLabel, PortfolioChart } from "./PortfolioChart";
import { btn, label, segment, segmented, size } from "./ui";

type Period = "day" | "month" | "all";
const PERIODS: { id: Period; name: string }[] = [
  { id: "day", name: "Latest day" },
  { id: "month", name: "Month" },
  { id: "all", name: "Since start" },
];

const MONTH_DAYS = 21;

function useMoney() {
  const inCad = store.displayCurrency.value === "CAD" || store.usdToCad.value === null;
  const money = (cad: number) => formatPrice(inCad ? cad : cad / store.usdToCad.value!);
  const signed = (cad: number) => `${cad >= 0 ? "+" : "−"}${money(Math.abs(cad))}`;
  return { money, signed };
}

export function PortfolioView() {
  const moves = store.sampleFailed.value ? "failed" : portfolioMoves.value;
  const isEmpty = moves !== "failed" && !store.isAccountLoading.value && store.trades.value.length === 0;

  return (
    <div class="h-full overflow-y-auto">
      <div class="mx-auto max-w-4xl px-4 py-6 sm:px-6">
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
        {store.user.value
          ? "You have $100,000 to practise with. Find a stock and choose Trade."
          : "Import the trades you’ve really made, or practise with $100,000: find a stock, choose Trade, and pick today or any past date."}
      </p>
      <div class="mt-5 flex flex-wrap gap-2">
        {!store.user.value && (
          <button type="button" onClick={() => (store.isImportOpen.value = true)} class={`${btn.primary} ${size.md}`}>
            Import trades
          </button>
        )}
        <button type="button" onClick={focusSearch} class={`${store.user.value ? btn.primary : btn.secondary} ${size.md}`}>
          Find a stock
        </button>
        {!store.user.value && (
          <button type="button" onClick={() => void store.loadSample()} class={`${btn.secondary} ${size.md}`}>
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
  const [period, setPeriod] = useState<Period>(store.isSample.value ? "all" : "day");
  const { money, signed } = useMoney();
  const { dates, values, yardstick, holdings } = moves;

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
      return { stock, days, parts, total: totalOf(parts), worth: latest.worth, latest };
    })
    .filter((row) => row.worth > 0 || Math.abs(row.total) > 0.005)
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  const parts = addParts(rows.map((row) => row.parts));

  const isToday = dates[last] === tradingDay(Date.now() / 1000);
  const when = period === "day" ? (isToday ? "today" : `on ${dayLabel(dates[last])}`) : period === "month" ? "over the past month" : `since ${dayLabel(dates[0])}`;
  const versus = yardstick.length > 0 ? total - (yardstick[last] - (startIndex < 0 ? start : yardstick[startIndex])) : null;

  const breakdown = [
    { name: "The market", part: parts.market },
    { name: "Sectors", part: parts.sector },
    { name: "The companies themselves", part: parts.own, strong: true },
    { name: "US dollar", part: parts.currency },
    { name: "Timing of trades", part: parts.timing },
  ].filter((row, i) => i < 3 || Math.abs(row.part) >= 0.5);

  const unusual = rows.filter((row) => row.worth > 0 && row.latest.date === dates[last] && row.latest.strays >= 2).slice(0, 3);
  const chance = last - startIndex >= MONTH_DAYS ? chanceOf(rows.flatMap((row) => row.days)) : null;
  const chartFrom = period === "month" ? Math.max(0, startIndex) : 0;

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
          <div class="mt-1 text-3xl font-semibold tracking-[-0.02em] tabular-nums text-ink">{money(values[last])}</div>
        </div>
        <div class="flex flex-wrap gap-2">
          <div class={segmented} role="group" aria-label="Period">
            {PERIODS.map(({ id, name }) => (
              <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)} class={`${segment(period === id)} h-7`}>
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
          {explainPortfolio(parts, before, when, money)}
        </p>
        {versus !== null && Math.abs(versus) >= 1 && (
          <p class="mt-1 text-sm text-ink-muted">
            {money(Math.abs(versus))} {versus > 0 ? "better" : "worse"} than the same money in {YARDSTICK}, one fund that holds the whole world’s stocks.
          </p>
        )}
        <div class="mt-5">
          <Breakdown rows={breakdown} format={signed} />
        </div>
        {chance !== null && Math.abs(parts.own) >= 1 && (
          <p class="mt-5 max-w-prose text-sm leading-relaxed text-ink-muted">
            <strong class="font-semibold text-ink">{chance < 0.05 ? "Probably not just luck." : parts.own < 0 ? "Could just be bad luck." : "Too early to call it skill."}</strong>{" "}
            The companies you picked {parts.own > 0 ? "added" : "cost you"} {money(Math.abs(parts.own))} beyond their markets and sectors. Chance alone would move them that far{" "}
            {chance < 0.01 ? "less than 1%" : `about ${Math.round(chance * 100)}%`} of the time.
          </p>
        )}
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
          <PortfolioChart dates={dates.slice(chartFrom)} values={values.slice(chartFrom)} yardstick={yardstick.slice(chartFrom)} money={money} />
        </section>
      )}

      <Holdings rows={rows} money={money} signed={signed} accountValue={values[last]} />
      <TradeHistory money={money} />
    </>
  );
}

const shareCount = (shares: number) => shares.toLocaleString("en-US", { maximumFractionDigits: 4 });

type HoldingRow = { stock: PortfolioMoves["holdings"][number]["stock"]; parts: ReturnType<typeof addParts>; total: number; worth: number };

function Holdings({ rows, money, signed, accountValue }: { rows: HoldingRow[]; money: (n: number) => string; signed: (n: number) => string; accountValue: number }) {
  const quantities = new Map(store.positions.value.map((position) => [position.symbol, position.quantity]));
  const cell = "py-2.5 pl-4 text-right tabular-nums";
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
            <th scope="col" class="hidden py-2 pl-4 text-right font-medium lg:table-cell">US dollar</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line">
          {rows.map(({ stock, parts, total, worth }) => (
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
                {money(worth)}
                <span class="block text-xs text-ink-subtle">{((worth / accountValue) * 100).toFixed(0)}%</span>
              </td>
              <td class={`${cell} font-medium`}>
                {amount(total)}
                <span class="block text-xs font-normal text-ink-subtle">{worth - total > 0 && worth > 0 ? formatPart(total / (worth - total)) : ""}</span>
              </td>
              <td class={`${cell} hidden lg:table-cell`}>{amount(parts.market)}</td>
              <td class={`${cell} hidden lg:table-cell`}>{amount(parts.sector)}</td>
              <td class={`${cell} hidden sm:table-cell`}>{amount(parts.own)}</td>
              <td class={`${cell} hidden lg:table-cell`}>{amount(parts.currency)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" class="py-2.5 text-left font-normal text-ink-muted">Cash</th>
            <td class={`${cell} text-ink`}>{money(store.cash.value)}</td>
            <td colSpan={5} />
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function TradeHistory({ money }: { money: (n: number) => string }) {
  const trades = [...store.trades.value].reverse();
  const names = new Map(store.stocks.value.map((stock) => [stock.symbol, companyName(stock.name)]));
  return (
    <details class="mt-8 text-sm">
      <summary class="font-semibold text-ink">
        {trades.length} {trades.length === 1 ? "trade" : "trades"}
      </summary>
      <ul class="mt-2 divide-y divide-line border-t border-line">
        {trades.map((trade) => (
          <li key={trade.id} class="flex items-baseline justify-between gap-4 py-2.5">
            <span class="min-w-0 truncate text-ink-soft">
              {trade.trade_type === "BUY" ? "Bought" : "Sold"} {shareCount(trade.quantity)} {names.get(trade.symbol) ?? trade.symbol} at {money(trade.price)}
            </span>
            <time dateTime={trade.created_at} class="shrink-0 text-xs text-ink-subtle">
              {dayLabel(tradingDay(Date.parse(trade.created_at) / 1000), true)}
            </time>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The account's value from the last known prices, for places that can't wait for the full history. */
export function accountValue(): number | null {
  const moves = portfolioMoves.value;
  if (moves && moves !== "failed" && !store.sampleFailed.value) return moves.values[moves.values.length - 1] ?? settle([], store.startingCash.value).cash;
  return null;
}
