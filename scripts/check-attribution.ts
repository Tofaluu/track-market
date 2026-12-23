// Measures how well the split holds up on real prices, for docs/attribution.md.
// Run with: npx vite-node scripts/check-attribution.ts
import { splitDays, type DailyClose, type DaySplit } from "../src/attribution";
import { benchmarksFor } from "../src/benchmarks";
import { judge } from "../src/portfolioMove";
import { fetchDailyCloses, formatYahooSymbol } from "../src/services/yahooFinance";
import { getStockExpectedCurrency } from "../src/stocks";
import { GLOBAL_TICKER_DIRECTORY } from "../src/tickerDatabase";

const square = (values: number[]) => values.reduce((sum, value) => sum + value * value, 0);

type Checked = { symbol: string; fund: string; closes: DailyClose[]; market: DailyClose[]; days: DaySplit[]; marketOnly: number; withSector: number; subtract: number };
const results: Checked[] = [];
const tooShort: string[] = [];

async function check(info: (typeof GLOBAL_TICKER_DIRECTORY)[number]) {
  const stock = { ...info, currency: getStockExpectedCurrency(info.symbol, info.sector) };
  const benchmarks = benchmarksFor(stock);
  if (!benchmarks?.sector) return;
  const [closes, market, sector] = await Promise.all([
    fetchDailyCloses(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), "2y"),
    fetchDailyCloses(benchmarks.market.symbol, "2y"),
    fetchDailyCloses(benchmarks.sector.symbol, "2y"),
  ]);
  const days = splitDays(closes, market, sector);
  if (days.length < 100) {
    tooShort.push(info.symbol);
    return;
  }
  const marketMoves = movesByDate(market);
  const all = square(days.map((day) => day.total));
  results.push({
    symbol: info.symbol,
    fund: benchmarks.sector.symbol,
    closes,
    market,
    days,
    marketOnly: 1 - square(days.map((day) => day.total - day.market)) / all,
    withSector: 1 - square(days.map((day) => day.own)) / all,
    // The shortcut most people use: the stock's move minus the index's
    subtract: 1 - square(days.map((day) => day.total - (marketMoves.get(day.date) ?? 0))) / all,
  });
}

function movesByDate(closes: DailyClose[]) {
  return new Map(closes.slice(1).map((point, i) => [point.date, point.close / closes[i].close - 1]));
}

for (let i = 0; i < GLOBAL_TICKER_DIRECTORY.length; i += 6) {
  await Promise.all(GLOBAL_TICKER_DIRECTORY.slice(i, i + 6).map(check));
}
// Downloads finish in any order, which would change the "repeatable" picks below
results.sort((a, b) => a.symbol.localeCompare(b.symbol));

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const strays = results.flatMap((result) => result.days.map((day) => Math.abs(day.own) / day.usual));

// The same check with each sector stood in for by the average of the other companies in it. A big company is part of its
// own sector fund, which flatters the fund; it can't be part of this.
const withPeers = results.flatMap((result) => {
  const peers = results.filter((other) => other !== result && other.fund === result.fund);
  if (peers.length < 3) return [];
  const moves = peers.map((peer) => movesByDate(peer.closes));
  let close = 100;
  const average = result.closes.map(({ date }) => {
    const known = moves.flatMap((byDate) => byDate.get(date) ?? []);
    if (known.length > 0) close *= 1 + known.reduce((sum, move) => sum + move, 0) / known.length;
    return { date, close };
  });
  const days = splitDays(result.closes, result.market, average);
  return { symbol: result.symbol, fund: result.withSector, peers: 1 - square(days.map((day) => day.own)) / square(days.map((day) => day.total)) };
});

// If the "luck" figure is right, portfolios picked blindly should look luckier than 5% of the time about 5% of the time.
// The random picks are repeatable, so two runs on the same prices agree.
let state = 12345;
const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
const shuffled = <T>(list: T[]) => list.map((item) => ({ item, at: random() })).sort((a, b) => a.at - b.at).map(({ item }) => item);
const sameSector = [...new Set(results.map((r) => r.fund))].map((fund) => results.filter((r) => r.fund === fund)).filter((group) => group.length >= 6);
const PICKS: [string, () => Checked[]][] = [
  ["1 company", () => shuffled(results).slice(0, 1)],
  ["6 companies", () => shuffled(results).slice(0, 6)],
  ["6 in one sector", () => shuffled(shuffled(sameSector)[0]).slice(0, 6)],
];
function luckCheck(name: string, pick: () => Checked[], length: number) {
  const chances: number[] = [];
  for (let i = 0; i < 2000; i++) {
    const picked = pick();
    const end = Math.min(...picked.map((r) => r.days.length)) - Math.floor(random() * 200);
    if (end < length) continue;
    const days = picked.flatMap((r) => r.days.slice(r.days.length - end, r.days.length - end + length).map((day) => ({ own: day.own, isSplit: true, date: day.date })));
    chances.push(judge(days)!.chance);
  }
  const below = [0.05, 0.2, 0.5].map((limit) => percent(chances.filter((chance) => chance < limit).length / chances.length)).join(" / ");
  return `luck, ${name}, ${length} days: under 5% / 20% / 50% came up ${below}`;
}

/** Someone who checks after every trading day for a year: how often blind picks look skilled at least once. */
function lookingCheck(name: string, pick: () => Checked[]) {
  let [clear, naive] = [0, 0];
  const people = 400;
  for (let i = 0; i < people; i++) {
    const picked = pick();
    const length = Math.min(250, ...picked.map((r) => r.days.length));
    const days = Array.from({ length }, (_, at) => ({
      date: String(at),
      isSplit: true,
      own: picked.reduce((sum, r) => sum + r.days[r.days.length - length + at].own, 0),
    }));
    const verdicts = days.map((_, at) => (at < 20 ? null : judge(days.slice(0, at + 1))));
    if (verdicts.some((verdict) => verdict?.isClear)) clear++;
    if (verdicts.some((verdict) => verdict && verdict.chance < 0.05)) naive++;
  }
  return `checking daily for a year, ${name}: called skill or its opposite at least once ${percent(clear / people)}, under 5% at least once ${percent(naive / people)}`;
}

console.log(`${results.length} companies, ${strays.length} days, each judged only by the year before it`);
if (tooShort.length) console.log(`skipped, too little history: ${tooShort.join(", ")}`);
console.log(`daily movement explained, middle company: index subtracted ${percent(middle(results.map((r) => r.subtract)))}, market ${percent(middle(results.map((r) => r.marketOnly)))}, market and sector ${percent(middle(results.map((r) => r.withSector)))}`);
console.log(`adding the sector helped ${results.filter((r) => r.withSector > r.marketOnly).length} of ${results.length}`);
console.log(`days past 2x the usual size: ${percent(strays.filter((s) => s >= 2).length / strays.length)}, past 3x: ${percent(strays.filter((s) => s >= 3).length / strays.length)}`);
console.log(`${withPeers.length} companies with 3 or more peers: sector fund ${percent(middle(withPeers.map((r) => r.fund)))}, average of peers instead ${percent(middle(withPeers.map((r) => r.peers)))}`);
for (const symbol of ["XOM", "RY", "NVDA", "TSLA"]) {
  const r = withPeers.find((item) => item.symbol === symbol);
  if (r) console.log(`  ${symbol}: fund ${percent(r.fund)}, peers ${percent(r.peers)}`);
}
for (const [name, pick] of PICKS) for (const length of [21, 63, 126, 250]) console.log(luckCheck(name, pick, length));
for (const [name, pick] of PICKS) console.log(lookingCheck(name, pick));
for (const r of results.sort((a, b) => b.withSector - a.withSector)) console.log(`${r.symbol.padEnd(8)} ${percent(r.marketOnly).padStart(7)} ${percent(r.withSector).padStart(7)}`);
