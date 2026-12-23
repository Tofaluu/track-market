// What a portfolio's ups and downs ride on. Owning six stocks can still be one bet if they all follow the same thing.
import type { DaySplit } from "./attribution";

export type ExposedHolding = {
  worth: number;
  company: string;
  /** Nothing for a fund that holds the whole market */
  days: DaySplit[];
  sector?: string;
  /** Daily moves of a broad fund, which are all the market's */
  marketMoves?: Map<string, number>;
};
export type Source = { name: string; kind: "market" | "sector" | "company"; share: number };
export type Exposure = {
  /** Where the daily swings came from over the past year, biggest first. The shares add up to 1. */
  sources: Source[];
  /** How far the invested money usually moves for each 1% the market does */
  follows: number;
};

const LOOK_BACK = 250;
const FEWEST_DAYS = 100;

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
function covariance(a: number[], b: number[]) {
  const [ma, mb] = [mean(a), mean(b)];
  return mean(a.map((value, i) => (value - ma) * (b[i] - mb)));
}

const totalsOf = ({ days, marketMoves }: Pick<ExposedHolding, "days" | "marketMoves">) => marketMoves ?? new Map(days.map((day) => [day.date, day.total]));

/** How closely a stock's daily moves followed a portfolio's over the past year, from -1 to 1. Null without enough shared days. */
export function likeness(stock: Omit<ExposedHolding, "worth">, holdings: ExposedHolding[]): number | null {
  const [own, ...others] = [stock, ...holdings].map(totalsOf);
  const dates = [...own.keys()].filter((date) => others.every((days) => days.has(date))).sort().slice(-LOOK_BACK);
  if (dates.length < FEWEST_DAYS || others.length === 0) return null;
  const a = dates.map((date) => own.get(date)!);
  const b = dates.map((date) => others.reduce((sum, days, i) => sum + holdings[i].worth * days.get(date)!, 0));
  const spread = Math.sqrt(covariance(a, a) * covariance(b, b));
  return spread === 0 ? null : covariance(a, b) / spread;
}

/** Replays the past year with today's holdings. Null when they haven't traded together for long enough. */
export function exposureOf(holdings: ExposedHolding[]): Exposure | null {
  const invested = holdings.reduce((sum, holding) => sum + holding.worth, 0);
  if (invested <= 0) return null;
  const byDate = holdings.map(({ days, marketMoves }) => marketMoves ?? new Map(days.map((day) => [day.date, day])));
  const dates = [...byDate[0].keys()].filter((date) => byDate.every((days) => days.has(date))).sort().slice(-LOOK_BACK);
  if (dates.length < FEWEST_DAYS) return null;

  const series = new Map<string, { name: string; kind: Source["kind"]; moves: number[] }>();
  const add = (kind: Source["kind"], name: string, at: number, move: number) => {
    const key = `${kind}:${name}`;
    if (!series.has(key)) series.set(key, { name, kind, moves: dates.map(() => 0) });
    series.get(key)!.moves[at] += move;
  };
  let follows = 0;
  holdings.forEach(({ worth, company, sector }, i) => {
    const weight = worth / invested;
    dates.forEach((date, at) => {
      const day = byDate[i].get(date)!;
      if (typeof day === "number") {
        add("market", "The market", at, weight * day);
        return;
      }
      add("market", "The market", at, weight * day.market);
      if (sector) add("sector", sector, at, weight * day.sector);
      add("company", company, at, weight * day.own);
    });
    const latest = byDate[i].get(dates[dates.length - 1])!;
    follows += weight * (typeof latest === "number" ? 1 : latest.follows);
  });

  const total = dates.map((_, at) => [...series.values()].reduce((sum, { moves }) => sum + moves[at], 0));
  const spread = covariance(total, total);
  if (spread === 0) return null;
  const sources = [...series.values()].map(({ name, kind, moves }) => ({ name, kind, share: covariance(moves, total) / spread }));
  return { sources: sources.sort((a, b) => b.share - a.share), follows };
}
