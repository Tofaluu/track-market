// Measures how well the split holds up on real prices, for docs/attribution.md.
// Run with: npx vite-node scripts/check-attribution.ts
import { splitDays, type DailyClose, type DaySplit } from "../src/attribution";
import { benchmarksFor } from "../src/benchmarks";
import { fetchDailyCloses, formatYahooSymbol } from "../src/services/yahooFinance";
import { getStockExpectedCurrency } from "../src/stocks";
import { GLOBAL_TICKER_DIRECTORY } from "../src/tickerDatabase";

const square = (values: number[]) => values.reduce((sum, value) => sum + value * value, 0);

const results: { symbol: string; days: DaySplit[]; marketOnly: number; withSector: number; subtract: number }[] = [];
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

console.log(`${results.length} companies, ${strays.length} days, each judged only by the year before it`);
if (tooShort.length) console.log(`skipped, too little history: ${tooShort.join(", ")}`);
console.log(`daily movement explained, middle company: index subtracted ${percent(middle(results.map((r) => r.subtract)))}, market ${percent(middle(results.map((r) => r.marketOnly)))}, market and sector ${percent(middle(results.map((r) => r.withSector)))}`);
console.log(`adding the sector helped ${results.filter((r) => r.withSector > r.marketOnly).length} of ${results.length}`);
console.log(`days past 2x the usual size: ${percent(strays.filter((s) => s >= 2).length / strays.length)}, past 3x: ${percent(strays.filter((s) => s >= 3).length / strays.length)}`);
for (const r of results.sort((a, b) => b.withSector - a.withSector)) console.log(`${r.symbol.padEnd(8)} ${percent(r.marketOnly).padStart(7)} ${percent(r.withSector).padStart(7)}`);
