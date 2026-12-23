// Splits a stock's move into the part the whole market explains, the part its sector explains, and what is left:
// the company's own. Plain least squares on daily closes; see docs/attribution.md for how well it holds up.

export type DailyClose = { date: string; close: number };

/** What a share would be worth with every dividend put back into it, starting from its first close. */
export function withDividends(closes: DailyClose[], dividends: { date: string; amount: number }[]): DailyClose[] {
  if (dividends.length === 0) return closes;
  let next = dividends.findIndex((paid) => paid.date > closes[0]?.date);
  if (next < 0) return closes;
  let worth = closes[0].close;
  return closes.map((day, i) => {
    if (i === 0) return day;
    let paid = 0;
    for (; next < dividends.length && dividends[next].date <= day.date; next++) paid += dividends[next].amount;
    worth *= (day.close + paid) / closes[i - 1].close;
    return { date: day.date, close: worth };
  });
}

/** Fractions of the starting price, so 0.02 is +2%. The three parts add up to `total`. */
export type Split = { total: number; market: number; sector: number; own: number };

export type DaySplit = Split & {
  /** How far the stock usually moves for each 1% the market does */
  follows: number;
  /** What the market fund and the sector fund themselves did, before how strongly the stock follows them */
  marketMove: number;
  sectorMove: number;
  date: string;
  /** The trading day it's measured from, usually the one before */
  from: string;
  /** How far the company's own part strays on a normal day (one standard deviation) */
  usual: number;
};

/** Each day is judged by the year of trading before it, never by itself or what came after. */
export const LOOKBACK_DAYS = 250;
const MIN_LOOKBACK_DAYS = 120;

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function slope(x: number[], y: number[]): number {
  const mx = mean(x);
  const my = mean(y);
  let shared = 0;
  let spread = 0;
  for (let i = 0; i < x.length; i++) {
    shared += (x[i] - mx) * (y[i] - my);
    spread += (x[i] - mx) ** 2;
  }
  return spread > 0 ? shared / spread : 0;
}

/** Keeps only the days every series traded, so a holiday on one exchange can't shift the others by a day. */
function alignByDate(series: DailyClose[][]): { dates: string[]; closes: number[][] } {
  const byDate = series.map((points) => new Map(points.map((point) => [point.date, point.close])));
  const dates = [...byDate[0].keys()].filter((date) => byDate.every((closes) => (closes.get(date) ?? 0) > 0)).sort();
  return { dates, closes: byDate.map((closes) => dates.map((date) => closes.get(date)!)) };
}

const returnsOf = (closes: number[]) => closes.slice(1).map((close, i) => close / closes[i] - 1);

/** Splits every day that has enough trading before it to judge by. */
export function splitDays(stock: DailyClose[], market: DailyClose[], sector?: DailyClose[]): DaySplit[] {
  const { dates, closes } = alignByDate(sector ? [stock, market, sector] : [stock, market]);
  const [stockMoves, marketMoves, sectorMoves] = closes.map(returnsOf);
  const days: DaySplit[] = [];

  for (let i = MIN_LOOKBACK_DAYS; i < stockMoves.length; i++) {
    const past = <T>(values: T[]) => values.slice(Math.max(0, i - LOOKBACK_DAYS), i);
    const pastMarket = past(marketMoves);
    const marketBeta = slope(pastMarket, past(stockMoves));
    let left = past(stockMoves).map((move, j) => move - marketBeta * pastMarket[j]);

    const marketPart = marketBeta * marketMoves[i];
    let sectorPart = 0;
    if (sectorMoves) {
      // The sector rides the market too, so only what it did beyond that counts as the sector's
      const sectorBeta = slope(pastMarket, past(sectorMoves));
      const pastSector = past(sectorMoves).map((move, j) => move - sectorBeta * pastMarket[j]);
      const follows = slope(pastSector, left);
      left = left.map((move, j) => move - follows * pastSector[j]);
      sectorPart = follows * (sectorMoves[i] - sectorBeta * marketMoves[i]);
    }

    const centre = mean(left);
    days.push({
      date: dates[i + 1],
      from: dates[i],
      total: stockMoves[i],
      market: marketPart,
      sector: sectorPart,
      own: stockMoves[i] - marketPart - sectorPart,
      follows: marketBeta,
      marketMove: marketMoves[i],
      sectorMove: sectorMoves?.[i] ?? 0,
      usual: Math.sqrt(mean(left.map((move) => (move - centre) ** 2))),
    });
  }
  return days;
}

export type Stretch = Omit<DaySplit, "date" | "from">;

/** Adds days up into one move. Each day counts by what the stock was worth going into it, so the parts still sum. */
export function addUp(days: DaySplit[]): Stretch {
  const sum = { total: 0, market: 0, sector: 0, own: 0, usual: 0, follows: 0, marketMove: 0, sectorMove: 0 };
  let worth = 1;
  let spread = 0;
  for (const day of days) {
    sum.market += worth * day.market;
    sum.sector += worth * day.sector;
    sum.own += worth * day.own;
    spread += (worth * day.usual) ** 2;
    worth *= 1 + day.total;
    sum.follows += day.follows / days.length;
    sum.marketMove = (1 + sum.marketMove) * (1 + day.marketMove) - 1;
    sum.sectorMove = (1 + sum.sectorMove) * (1 + day.sectorMove) - 1;
  }
  sum.total = worth - 1;
  sum.usual = Math.sqrt(spread);
  return sum;
}

/** Days when the company itself moved far more than it usually does, biggest first. */
export function standoutDays(days: DaySplit[], limit = 5): DaySplit[] {
  const size = (day: DaySplit) => Math.abs(day.own) / (day.usual || Infinity);
  return days
    .filter((day) => size(day) >= 3)
    .sort((a, b) => size(b) - size(a))
    .slice(0, limit);
}
