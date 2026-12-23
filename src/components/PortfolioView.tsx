// The home screen: whether the portfolio beat the market, which stocks did it, and why.
import { Fragment } from "preact";
import { signal } from "@preact/signals";
import { explainPortfolio, formatPart } from "../explainMove";
import { companyName, formatMoney } from "../format";
import { dayOfTrade } from "../ledger";
import { portfolioMoves, refreshPortfolio, type PortfolioMoves } from "../portfolio";
import { addParts, judge, MOST_YEARS, totalOf, NO_PARTS, yearlyReturn, heldIn, gapOver } from "../portfolioMove";
import { isGone } from "../stocks";
import { portfolioPrompt } from "../services/gemini";
import { formatYahooSymbol, tradingDay } from "../services/yahooFinance";
import { store } from "../state";
import { Breakdown, Headline, type BreakdownRow } from "./Breakdown";
import { Exposure, hasExposure } from "./Exposure";
import { RandomPickers } from "./RandomPickers";
import { AskGemini, type Suggestion } from "./AskGemini";
import { Headlines } from "./Headlines";
import { StockGaps } from "./StockGaps";
import { HowItWorks } from "./HowItWorks";
import { thinned, toHash } from "../shared";
import { dayLabel, PortfolioChart } from "./PortfolioChart";
import { shareCount, TradeHistory } from "./TradeHistory";
import { btn, label, segment, segmented, size } from "./ui";

const DETAILS = [
  { id: "holdings", name: "Holdings" },
  { id: "trades", name: "Trades" },
  { id: "luck", name: "Skill or luck?" },
  { id: "exposure", name: "What moves it" },
] as const;
type Period = "day" | "month" | "all";
const PERIODS: { id: Period; name: string }[] = [
  { id: "day", name: "Today" },
  { id: "month", name: "Month" },
  { id: "all", name: "Since start" },
];

const MONTH_DAYS = 21;
/** Kept here so it outlasts the loading screen after a trade or a change of currency */
const chosenPeriod = signal<Period | null>(null);
const isSplitOpen = signal(false);
const chosenDetail = signal<(typeof DETAILS)[number]["id"]>("holdings");
/** A stretch dragged out on the chart, from the close it starts at to the one it ends on. Takes over from the period. */
/** `start` is the first day of the portfolio it was picked on, since it means nothing on another */
const chosenRange = signal<{ from: string; to: string; start: string } | null>(null);

const yearsLabel = (years: number) => (years < 1 ? `${Math.round(years * 12)} months` : Math.round(years) === 1 ? "1 year" : `${Math.round(years)} years`);
const signed = (amount: number) => `${amount >= 0 ? "+" : "−"}${formatMoney(Math.abs(amount))}`;

export function PortfolioView() {
  const moves = store.sampleFailed.value || store.accountFailed.value ? "failed" : portfolioMoves.value;
  const isEmpty = moves !== "failed" && !store.isAccountLoading.value && store.trades.value.length === 0;

  return (
    <div class="h-full overflow-y-auto">
      <div class="mx-auto max-w-[66rem] px-4 py-5 sm:px-8 sm:py-7">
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
            <p class="mt-1.5 text-sm text-ink-muted">{store.accountFailed.value ? "Your account didn’t answer. Nothing in it has changed." : "Yahoo Finance didn’t send every price it needs."}</p>
            <button type="button" onClick={() => void (store.accountFailed.value ? store.switchPortfolio(false) : store.sampleFailed.value ? store.loadSample() : refreshPortfolio())} class={`${btn.secondary} ${size.md} mt-4`}>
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
        {!store.ownsAccount.value && (
          <button type="button" onClick={() => void store.showSample()} class={`${btn.secondary} ${size.md}`}>
            Show the sample
          </button>
        )}
        {store.ownsAccount.value && !store.inAccount.value && store.localTrades() && (
          <button type="button" onClick={() => store.copyLocalTrades()} class={`${btn.secondary} ${size.md}`}>
            Copy the trades in this browser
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

/** The first day of the same month a stock's own chart shows, which is measured from the close before it. */
function monthBefore(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  // The 31st of a shorter month is its last day
  return new Date(Date.UTC(year, month - 2, Math.min(day, new Date(Date.UTC(year, month - 1, 0)).getUTCDate()))).toISOString().slice(0, 10);
}

function Portfolio({ moves }: { moves: PortfolioMoves }) {
  const period = chosenPeriod.value ?? "all";
  const { dates, values, deposits, cashMoves, growth, idle, yardstickName, holdings } = moves;

  const last = dates.length - 1;
  const range = chosenRange.value?.start === dates[0] ? chosenRange.value : null;
  const [rangeFrom, rangeTo] = range ? [dates.indexOf(range.from), dates.indexOf(range.to)] : [-1, -1];
  const isRange = rangeFrom >= 0 && rangeTo > rangeFrom;
  // The day the period is measured from; -1 is the cash before the first trade
  const startIndex = isRange ? rangeFrom : period === "all" ? -1 : period === "day" ? last - 1 : dates.filter((date) => date < monthBefore(dates[last])).length - 1;
  const endIndex = isRange ? rangeTo : last;
  const startDate = startIndex < 0 ? "" : dates[startIndex];
  const endDate = dates[endIndex];
  const start = store.startingCash.value;
  const before = startIndex < 0 ? start : values[startIndex];
  const putIn = deposits.slice(startIndex + 1, endIndex + 1).reduce((sum, amount) => sum + amount, 0);
  /** The money that could have gained or lost: what was there, and what was added since */
  const invested = before + putIn;
  const total = values[endIndex] - invested;

  const rows = holdings
    .map(({ stock, history, between, bets }) => {
      const days = history.filter((day) => day.date > startDate && day.date <= endDate);
      const parts = between(startDate, endDate);
      const latest = history[history.length - 1];
      const openedWith = history.reduce((worth, day) => (day.date <= startDate ? day.worth : worth), 0);
      const bought = store.trades.value.reduce(
        (sum, trade) => (trade.symbol === stock.symbol && trade.trade_type === "BUY" && dayOfTrade(trade) > startDate && (dayOfTrade(trade) <= endDate || endIndex === last) ? sum + trade.quantity * trade.price : sum),
        0,
      );
      return { invested: openedWith + bought, stock, days, bets, parts, total: totalOf(parts), worth: latest.worth, latest };
    })
    .filter((row) => row.worth > 0 || Math.abs(row.total) > 0.005)
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  const cashPart = cashMoves.slice(startIndex + 1, endIndex + 1).reduce((sum, amount) => sum + amount, 0);
  const parts = addParts([...rows.map((row) => row.parts), { ...NO_PARTS, currency: cashPart }]);

  const isToday = dates[last] === tradingDay(Date.now() / 1000);
  const when = isRange ? `from ${dayLabel(dates[startIndex])} to ${dayLabel(endDate)}` : period === "day" ? (isToday ? "today" : `on ${dayLabel(dates[last])}`) : period === "month" ? "over the past month" : `since ${dayLabel(dates[0])}`;
  /** The same money, left alone in the fund */
  const heldFrom = (start: number, from: number, to: number) => heldIn(growth, start - idle[Math.max(0, from)], deposits, from, to).map((worth, i) => worth + idle[from + 1 + i]);
  const held = growth.length > 0 ? heldFrom(before, startIndex, endIndex) : [];
  const versus = held.length > 0 ? values[endIndex] - held[held.length - 1] : null;

  const otherCurrency = store.currency.value === "CAD" ? "US dollar" : "Canadian dollar";
  const hasNarrowFund = holdings.some((holding) => !holding.isCompany && !holding.isBroadFund && !holding.isDollar && !isGone(holding.stock.symbol));
  const breakdown: BreakdownRow[] = [
    { name: "The market", part: parts.market, cause: "market" },
    { name: hasNarrowFund ? "Sectors and other funds" : "Sectors", part: parts.sector, cause: "sector" },
    { name: "The companies themselves", part: parts.own, cause: "company" },
    { name: otherCurrency, part: parts.currency },
    { name: "Trade timing and fees", part: parts.timing },
    { name: "Couldn’t be split", part: parts.unknown },
  ];
  // Exchange rates and timing only show when they mattered
  const shownParts = breakdown.filter((row) => row.cause || Math.abs(row.part) >= 0.5);

  const unusual = rows.filter((row) => row.worth > 0 && row.latest.date === dates[last] && row.latest.strays >= 2).slice(0, 3);
  const isWhole = startIndex < 0 && endIndex === last;
  // Any record has a lucky stretch in it, so a stretch someone chose says nothing about luck
  // Nor does one picked by someone who could already see how it turned out
  const isHindsight = store.trades.value.some((trade) => trade.isHindsight);
  const verdict = isWhole && !isHindsight && last >= MONTH_DAYS ? judge(rows.flatMap((row) => row.bets)) : null;
  // The odds are for the average day. Big swings can still leave the total on the other side of zero.
  const agrees = verdict !== null && verdict.isAhead === parts.own > 0;
  const isClear = verdict !== null && verdict.isClear && agrees;
  // With every company sold, there is nothing more to learn from waiting
  const ownsCompanies = rows.some((row) => row.worth > 0 && holdings.some((holding) => holding.stock === row.stock && holding.isCompany));
  // Two companies pulling hard against each other say more than "no single cause"
  const byOwn = rows.filter((row) => holdings.some((holding) => holding.stock === row.stock && holding.isCompany)).sort((a, b) => b.parts.own - a.parts.own);
  const [best, worst] = [byOwn[0], byOwn[byOwn.length - 1]];
  const dollars = (amount: number) => (Math.abs(amount) < 1 ? formatMoney(Math.abs(amount)) : formatMoney(Math.round(Math.abs(amount))).replace(/\.00$/, ""));
  const contrast =
    best && parts.own * total > 0 && Math.abs(parts.own) >= Math.max(...[parts.market, parts.sector, parts.currency, parts.timing].map((part) => part * Math.sign(total))) && best.parts.own > Math.abs(total) * 0.3 && worst.parts.own < -Math.abs(total) * 0.3
      ? `${companyName(best.stock.name)} itself made ${dollars(best.parts.own)}, ${companyName(worst.stock.name)} itself lost ${dollars(worst.parts.own)}.`
      : undefined;
  const spunOff = holdings.some((holding) => holding.hasSpinOff);
  const dividends = rows.reduce((sum, row) => sum + row.days.reduce((paid, day) => paid + day.dividends, 0), 0);
  const payments = [{ date: dates[0], amount: start - idle[0] }, ...deposits.map((amount, i) => ({ date: dates[i], amount }))].filter(({ amount }) => amount > 0);
  const made = isWhole ? yearlyReturn(payments, { date: endDate, amount: values[last] - idle[last] }) : null;
  const yearly = made !== null && Math.abs(made) >= 0.0005 ? made : null;
  const yearlyInFund = yearly !== null && held.length > 0 ? yearlyReturn(payments, { date: endDate, amount: held[held.length - 1] - idle[last] }) : null;
  const spare = isWhole ? idle[last] : 0;
  const hasSpare = spare >= invested * 0.02;
  const facts = [
    hasSpare && `The comparison with ${yardstickName.replace(".TO", "")} covers the ${formatMoney(invested - spare)} you’ve used, and leaves out the ${formatMoney(spare)} you never spent.`,
    isWhole && store.isFunded.value && payments.length > 1 && `You put in ${formatMoney(invested)} in all.`,
    yearly !== null && `That’s ${formatPart(yearly)} a year on the money you ${hasSpare ? "used" : "put in"}${yearlyInFund === null ? "" : `, against ${formatPart(yearlyInFund)} in ${yardstickName.replace(".TO", "")}`}.`,
    dividends >= 1 && `Includes ${formatMoney(dividends)} in dividends${spunOff ? " and spin-offs" : ""}.`,
  ].filter(Boolean);
  const fundName = yardstickName.replace(".TO", "");
  const gaps =
    versus === null
      ? []
      : rows
          .filter((row) => !holdings.some((holding) => holding.stock === row.stock && holding.isBroadFund))
          .map(({ stock, worth }) => {
            const { history } = holdings.find((holding) => holding.stock === stock)!;
            return { stock, gap: gapOver(history, dates, growth, startIndex, endIndex), isSold: worth === 0, canOpen: !isGone(stock.symbol) };
          })
          .sort((a, b) => b.gap - a.gap);
  const ownsFund = rows.some((row) => holdings.some((holding) => holding.stock === row.stock && holding.isBroadFund));
  const rest = { name: ownsFund ? (rows.some((row) => row.stock.symbol === yardstickName) ? `${fundName} and cash` : "Index funds and cash") : "Cash", gap: (versus ?? 0) - gaps.reduce((sum, { gap }) => sum + gap, 0) };
  const isLevel = versus !== null && Math.abs(versus) < Math.max(1, (invested - idle[last]) * 0.0005);
  const against = isWhole ? "" : ` ${when}`;
  const [helped, hurt] = [gaps[0]?.gap >= 1 ? companyName(gaps[0].stock.name) : "", gaps[gaps.length - 1]?.gap <= -1 ? companyName(gaps[gaps.length - 1].stock.name) : ""];
  const pulled = helped && hurt ? ` ${helped} helped most, and ${hurt} hurt most.` : helped || hurt ? ` ${helped || hurt} ${helped ? "helped" : "hurt"} most.` : "";
  const percentMade = `${Math.abs((total / invested) * 100).toFixed(1)}%`;
  const isNow = endIndex === last;
  const moved = Math.abs(total) < 0.5 ? `Your account ${isNow ? "is" : "was"} flat ${when}` : `Your account ${isNow ? "is" : "went"} ${total > 0 ? "up" : "down"} ${dollars(total)} (${percentMade}) ${when}`;
  const ends = isNow ? `, ${Math.abs(total) < 0.5 ? "at" : "to"} ${dollars(values[last])} ${store.currency.value}` : "";
  const chartFrom = period === "month" && !isRange ? Math.max(0, startIndex) : 0;

  const details = DETAILS.filter(({ id }) => (id === "exposure" ? hasExposure(holdings) : id !== "luck" || holdings.some((holding) => holding.isCompany)));
  const detail = details.some(({ id }) => id === chosenDetail.value) ? chosenDetail.value : "holdings";

  const quantities = new Map(store.positions.value.map((position) => [position.symbol, position.quantity]));
  const whole = (amount: number) => `${amount < 0 ? "−" : "+"}${dollars(amount)}`;
  /** Everything on screen, for a question about it */
  const portfolioFacts = [
    `Period: ${isRange ? when : `${isWhole ? "since the first purchase on" : "from the close on"} ${isWhole ? dates[0] : startDate}`} to ${endDate}. All amounts are in ${store.currency.value}.`,
    `Account: ${dollars(values[endIndex])}, a change of ${whole(total)} (${formatPart(total / invested)}).`,
    ...(versus === null ? [] : [`The same money in ${fundName}, a fund of the whole world's stocks, would be ${dollars(held[held.length - 1])}, so the account is ${whole(versus)} against it.`]),
    `The change splits into: ${shownParts.map((row) => `${row.name.toLowerCase()} ${whole(row.part)}`).join(", ")}.`,
    ...rows.map(({ stock, parts, total, worth }) => {
      const gap = gaps.find((found) => found.stock === stock);
      return `${companyName(stock.name)} (${stock.symbol}): ${worth > 0 ? `${shareCount(quantities.get(stock.symbol) ?? 0)} shares worth ${dollars(worth)}, ${((worth / values[last]) * 100).toFixed(0)}% of the account` : "sold"}; changed ${whole(total)} (market ${whole(parts.market)}, sector ${whole(parts.sector)}, itself ${whole(parts.own)})${gap ? `; ${whole(gap.gap)} against the same money in ${fundName}` : ""}.`;
    }),
    `Cash: ${dollars(store.cash.value)}.`,
  ].join("\n");
  const suggest = (label: string, question: string, example: string): Suggestion => ({ label, prompt: portfolioPrompt(portfolioFacts, question), example: store.isSample.value && isWhole ? `sample-${store.currency.value}/${example}` : undefined });
  const suggestions = [
    suggest("What went right and wrong?", "What went right and wrong over this period, and what was behind the biggest winner and loser against the market? Find the news from those days.", "review"),
    suggest("What am I betting on?", "What am I really betting on? Say what these holdings have in common, what would hurt most of them at once, and what they don't cover.", "bets"),
    suggest("What’s coming up?", "Which dated events in the next two months matter most to what I own, such as earnings reports, dividends and central bank decisions? Only events with a published date.", "ahead"),
  ];

  const downloadTrades = () => {
    const url = URL.createObjectURL(new Blob([store.exportTrades()], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: "trackmarket-trades.csv" }).click();
    URL.revokeObjectURL(url);
  };
  const copyLink = async () => {
    const share = (amount: number) => amount / invested;
    const gains = (series: number[]) => {
      let added = 0;
      return thinned([0, ...series.map((value, i) => share(value - before - (added += deposits[startIndex + 1 + i])))]);
    };
    const hash = toHash({
      // A stretch is measured from the close it starts at, as the headline says it
      from: isRange ? startDate : dates[startIndex + 1],
      to: endDate,
      parts: { market: share(parts.market), sector: share(parts.sector), own: share(parts.own), currency: share(parts.currency), timing: share(parts.timing), unknown: share(parts.unknown) },
      versus: versus && share(versus),
      chance: verdict && agrees ? verdict.chance : null,
      yardstick: yardstickName.replace(".TO", ""),
      currency: store.currency.value,
      isSample: store.isSample.value,
      ...(held.length > 5 && { line: { yours: gains(values.slice(startIndex + 1, endIndex + 1)), fund: gains(held) } }),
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
      <section aria-label="Why it moved">
        <header class="flex items-start justify-between gap-x-6 gap-y-4 max-sm:flex-col max-sm:gap-y-3">
          <div aria-live="polite">
            <h1 class="text-[1.625rem] leading-8 font-semibold tracking-[-0.02em] text-balance text-ink sm:text-[2rem] sm:leading-[2.375rem]">
              {versus === null ? <Headline said={{ headline: `${moved}.` }} /> : isLevel ? `You${isNow ? "’re" : " were"} level with the market${against}.` : `You${isNow ? "’re" : " were"} ${dollars(versus)} ${versus > 0 ? "ahead of" : "behind"} the market${against}.`}
            </h1>
            <p class="mt-1.5 text-[0.9375rem] leading-6 text-ink-muted sm:text-base">
              {versus === null ? `The market’s own prices didn’t arrive, so there’s nothing to compare with.` : `${moved}${ends}.${pulled}`}
            </p>
          </div>
          {store.isSample.value && (
            <div class="flex shrink-0 items-center gap-x-3 gap-y-1 max-sm:w-full max-sm:justify-between sm:flex-col sm:items-end">
              <button type="button" onClick={() => (store.isImportOpen.value = true)} class={`${btn.primary} h-9 px-3.5 text-sm max-sm:h-11`}>
                Import my trades
              </button>
              <p class="text-xs text-ink-subtle">
                This is a sample.{" "}
                <button type="button" onClick={() => store.startFresh()} class="underline decoration-ink-faint underline-offset-[3px] hover:text-ink">
                  Start empty
                </button>
              </p>
            </div>
          )}
        </header>
        {dates.length > 1 && (
          <div class="mt-5">
            <PortfolioChart
              dates={dates.slice(chartFrom)}
              values={values.slice(chartFrom)}
              yardstick={growth.length === 0 ? [] : chartFrom > 0 ? [before, ...held] : heldFrom(start, -1, last)}
              deposits={deposits.slice(chartFrom)}
              money={dollars}
              range={isRange ? { from: rangeFrom - chartFrom, to: rangeTo - chartFrom } : null}
              onRange={(picked) => (chosenRange.value = picked && { from: dates[picked.from + chartFrom], to: dates[picked.to + chartFrom], start: dates[0] })}
              onShare={() => void copyLink()}
            >
              <div class={`${segmented} max-sm:min-w-0 max-sm:flex-1`} role="group" aria-label="Period">
                {PERIODS.map(({ id, name }) => (
                  <button key={id} type="button" aria-pressed={!isRange && period === id} onClick={() => ((chosenRange.value = null), (chosenPeriod.value = id))} class={`${segment(!isRange && period === id)} h-7 whitespace-nowrap max-sm:h-9 max-sm:flex-1 max-sm:px-1.5`}>
                    {id === "day" && !isToday ? "Latest day" : id === "all" ? `Since ${dayLabel(dates[0])}` : name}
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
                    class={`${segment(store.displayCurrency.value === currency)} h-7 max-sm:h-9`}
                  >
                    {currency}
                  </button>
                ))}
              </div>
            </PortfolioChart>
          </div>
        )}
        {gaps.some(({ gap }) => Math.abs(gap) >= 1) && (
          <div class="mt-6">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4">
              <h2 class="text-sm font-semibold text-ink">Which stocks did it</h2>
              <p class="text-xs text-ink-subtle">The market here is {fundName}, a fund of the whole world’s stocks</p>
            </div>
            <StockGaps gaps={gaps} rest={rest} money={dollars} onOpen={(symbol) => store.open(symbol)} />
          </div>
        )}
        <details class="group border-b border-line text-sm" open={isSplitOpen.value} onToggle={(event) => (isSplitOpen.value = event.currentTarget.open)}>
          <summary class="flex h-11 list-none items-center gap-2 text-ink-muted hover:text-ink [&::-webkit-details-marker]:hidden">
            <svg class="h-3 w-3 transition-transform duration-150 group-open:rotate-90" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m4 2 4 4-4 4" />
            </svg>
            Was it the market, the sector or the company?
          </summary>
          <div class="pb-5">
            <p class="mb-4 max-w-prose text-base font-semibold text-ink">
              <Headline said={explainPortfolio(parts, invested, when, formatMoney, `the ${otherCurrency}`, contrast)} />
            </p>
            <Breakdown rows={shownParts} total={totalOf(parts)} format={signed} />
            {facts.length > 0 && <p class="mt-4 max-w-prose text-ink-muted">{facts.join(" ")}</p>}
            <HowItWorks showsLuck={verdict !== null} />
          </div>
        </details>
      </section>

      {store.missing.value.length > 0 && (
        <p class="mt-4 max-w-prose text-sm leading-relaxed text-ink-muted">
          {store.missing.value.join(", ")} {store.missing.value.length === 1 ? "isn’t" : "aren’t"} fully counted. Some of their trades had no price or no matching purchase to go by, so your real record could be better or worse.
        </p>
      )}

      <AskGemini
        title="Ask about your portfolio"
        scope={`portfolio/${store.isSample.value ? "sample" : dates[0]}/${store.trades.value.length}/${startIndex}/${endDate}/${store.currency.value}`}
        placeholder={hurt ? `Why am I behind on ${hurt}?` : "What do my stocks have in common?"}
        suggestions={suggestions}
        promptFor={(question) => portfolioPrompt(portfolioFacts, question)}
      >
        Sends the figures on this page to Google.
      </AskGemini>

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

      <div class={`${segmented} mt-10 w-fit max-sm:w-full`} role="group" aria-label="Details">
        {details.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={detail === id} onClick={() => (chosenDetail.value = id)} class={`${segment(detail === id)} h-7 whitespace-nowrap max-sm:h-9 max-sm:flex-1 max-sm:px-1.5`}>
            {name}
          </button>
        ))}
      </div>
      {detail === "holdings" && <Holdings rows={rows} cashPart={cashPart} accountValue={values[last]} otherCurrency={otherCurrency} />}
      {detail === "luck" && (
        <RandomPickers moves={moves}>
          {isHindsight && (
            <p class="mt-1 max-w-prose text-sm leading-relaxed text-ink-muted">
              <strong class="font-semibold text-ink">Can’t say: some of these were picked in hindsight.</strong> You entered trades more than a week after their dates, when you could see how they turned out. Only trades made at the time, or imported from a broker, can be judged.
            </p>
          )}
          {verdict !== null && Math.abs(parts.own) >= 1 && (
            <p class="mt-1 max-w-prose text-sm leading-relaxed text-ink-muted">
              <strong class="font-semibold text-ink">
                {!agrees
                  ? "Too close to luck to tell."
                  : isClear
                    ? "Hard to put down to luck."
                    : verdict.chance < 0.05
                      ? "Unusual, but not proven."
                      : parts.own < 0
                        ? "Could just be bad luck."
                        : "Could just be good luck."}
              </strong>{" "}
              Without their markets and sectors, the companies you picked {parts.own > 0 ? "added" : "cost you"} {formatMoney(Math.abs(parts.own))}.{" "}
              {agrees
                ? `Chance alone would move them that far ${verdict.chance < 0.01 ? "less than 1%" : `about ${Math.round(verdict.chance * 100)}%`} of the time.`
                : `Yet on an average day they did slightly ${verdict.isAhead ? "better" : "worse"} than their sectors. A few big swings made the difference.`}
              {agrees && !isClear && verdict.chance < 0.05 && " Anyone who keeps checking sees a number that small sooner or later."}
              {agrees && !isClear && ownsCompanies && verdict.chance < 0.2 && ` At this pace it would take ${verdict.yearsToTell === null ? `more than ${MOST_YEARS} years` : `about another ${yearsLabel(verdict.yearsToTell)}`} to tell.`}
            </p>
          )}
        </RandomPickers>
      )}
      {detail === "exposure" && <Exposure holdings={holdings} />}
      {detail === "trades" && <TradeHistory holdings={holdings} />}
      {!store.inAccount.value && !store.isSample.value && (
        <div class="mt-6 flex flex-wrap gap-2">
          <button type="button" onClick={() => (store.isImportOpen.value = true)} class={`${btn.secondary} ${size.sm}`}>
            Import trades
          </button>
          <button type="button" onClick={() => store.startFresh()} class={`${btn.ghost} ${size.sm}`}>
            Start empty
          </button>
          <button type="button" onClick={downloadTrades} class={`${btn.ghost} ${size.sm}`}>
            Save trades as CSV
          </button>
          {!store.ownsAccount.value && (
            <button type="button" onClick={() => void store.showSample()} class={`${btn.ghost} ${size.sm}`}>
              Show the sample
            </button>
          )}
        </div>
      )}
    </>
  );
}

type HoldingRow = { stock: PortfolioMoves["holdings"][number]["stock"]; parts: ReturnType<typeof addParts>; total: number; worth: number; invested: number };

function Holdings({ rows, cashPart, accountValue, otherCurrency }: { rows: HoldingRow[]; cashPart: number; accountValue: number; otherCurrency: string }) {
  const quantities = new Map(store.positions.value.map((position) => [position.symbol, position.quantity]));
  const cell = "py-2.5 pl-4 text-right tabular-nums";
  const hasCurrency = Math.abs(cashPart) >= 0.5 || rows.some((row) => Math.abs(row.parts.currency) >= 0.5);
  const amount = (value: number) => <span class={Math.abs(value) < 0.5 ? "text-ink-subtle" : value > 0 ? "text-up" : "text-down"}>{Math.abs(value) < 0.5 ? "—" : signed(value)}</span>;
  return (
    <section aria-labelledby="holdings-heading" class="mt-4">
      <h3 id="holdings-heading" class="sr-only">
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
            <Fragment key={stock.symbol}>
            <tr class={`max-sm:border-b-0 ${isGone(stock.symbol) ? "border-b!" : "cursor-pointer transition-colors hover:bg-raised"}`} onClick={() => !isGone(stock.symbol) && store.open(stock.symbol)}>
              <th scope="row" class="max-w-40 py-2.5 text-left font-normal">
                <button type="button" disabled={isGone(stock.symbol)} class="block w-full text-left">
                  <span class="font-semibold text-ink">{isGone(stock.symbol) ? stock.name : stock.symbol}</span>
                  <span class="block truncate text-xs text-ink-muted">
                    {quantities.has(stock.symbol) ? `${shareCount(quantities.get(stock.symbol)!)} ${quantities.get(stock.symbol) === 1 ? "share" : "shares"}` : isGone(stock.symbol) ? "Not listed any more" : "Sold"}
                  </span>
                </button>
              </th>
              <td class={`${cell} text-ink`}>
                {formatMoney(worth)}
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
            {(parts.market !== 0 || parts.own !== 0) && (
              <tr class="sm:hidden">
                <td colSpan={3} class="pb-2.5 text-xs tabular-nums text-ink-subtle">
                  Market {amount(parts.market)} · Sector {amount(parts.sector)} · Itself {amount(parts.own)}
                </td>
              </tr>
            )}
            </Fragment>
          ))}
          <tr>
            <th scope="row" class="py-2.5 text-left font-normal text-ink-muted">
              Cash
              {store.home.value !== store.currency.value && <span class="block text-xs text-ink-subtle">Kept in {store.home.value}</span>}
            </th>
            <td class={`${cell} text-ink`}>{formatMoney(store.cash.value)}</td>
            <td class={`${cell} font-medium`}>{Math.abs(cashPart) >= 0.5 && amount(cashPart)}</td>
            <td class="hidden lg:table-cell" colSpan={2} />
            <td class="hidden sm:table-cell" />
            {hasCurrency && <td class={`${cell} hidden lg:table-cell`}>{Math.abs(cashPart) >= 0.5 && amount(cashPart)}</td>}
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/** The account's value from the last known prices, for places that can't wait for the full history. */
export function accountValue(): number | null {
  const moves = portfolioMoves.value;
  if (moves && moves !== "failed" && !store.sampleFailed.value && !store.accountFailed.value) return moves.values[moves.values.length - 1] ?? store.startingCash.value;
  return null;
}
