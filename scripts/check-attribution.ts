// Measures how well the split holds up on real prices, for docs/attribution.md.
// Run with: npx vite-node scripts/check-attribution.ts
import { splitDays, type DailyClose, type DaySplit } from "../src/attribution";
import { benchmarksFor } from "../src/benchmarks";
import { chanceOf, NO_PARTS } from "../src/portfolioMove";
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

// If the "luck" figure is right, plain companies should look luckier than 5% of the time about 5% of the time
function luckCheck(length: number) {
  const chances = results.flatMap(({ days }) => {
    const found: number[] = [];
    for (let end = days.length; end - length >= 0; end -= length) {
      const stretch = days.slice(end - length, end);
      const chance = chanceOf(stretch.map((day) => ({ ...NO_PARTS, own: day.own, swing: day.usual, date: day.date, worth: 0, strays: 0 })));
      if (chance !== null) found.push(chance);
    }
    return found;
  });
  const below = (limit: number) => percent(chances.filter((chance) => chance < limit).length / chances.length);
  return `${length} days (${chances.length} stretches): under 5% came up ${below(0.05)}, under 20% ${below(0.2)}, under 50% ${below(0.5)}`;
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
console.log(`luck: ${[21, 63, 126].map(luckCheck).join("\n      ")}`);
for (const r of results.sort((a, b) => b.withSector - a.withSector)) console.log(`${r.symbol.padEnd(8)} ${percent(r.marketOnly).padStart(7)} ${percent(r.withSector).padStart(7)}`);
