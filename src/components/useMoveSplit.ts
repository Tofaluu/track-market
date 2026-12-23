import { useEffect, useState } from "preact/hooks";
import { splitDays, type DaySplit } from "../attribution";
import { benchmarksFor, type Benchmarks } from "../benchmarks";
import { fetchDailyCloses, formatYahooSymbol } from "../services/yahooFinance";
import { store } from "../state";
import type { Stock } from "../stocks";

export type MoveSplit =
  | { status: "loading" | "failed" | "fund" | "too-new" }
  | { status: "ready"; days: DaySplit[]; benchmarks: Benchmarks };

/** The split of every recent day of a stock, kept current while the market is open. */
export function useMoveSplit(stock: Stock, range: "2y" | "10y"): MoveSplit {
  const key = `${stock.symbol}:${range}`;
  const [loaded, setLoaded] = useState<{ key: string; split: MoveSplit }>({ key: "", split: { status: "loading" } });
  const isOpen = store.isMarketOpen.value;

  useEffect(() => {
    const benchmarks = benchmarksFor(stock);
    if (!benchmarks) {
      setLoaded({ key, split: { status: "fund" } });
      return;
    }
    let isCurrent = true;
    const load = async () => {
      const [closes, market, sector] = await Promise.all([
        fetchDailyCloses(formatYahooSymbol(stock.symbol, stock.sector, stock.currency), range),
        fetchDailyCloses(benchmarks.market.symbol, range),
        benchmarks.sector ? fetchDailyCloses(benchmarks.sector.symbol, range) : [],
      ]);
      if (!isCurrent) return;
      if (closes.length === 0 || market.length === 0) {
        // A failed refresh keeps what is already on screen
        setLoaded((current) => (current.key === key && current.split.status === "ready" ? current : { key, split: { status: "failed" } }));
        return;
      }
      const hasSector = sector.length > 0;
      const days = splitDays(closes, market, hasSector ? sector : undefined);
      setLoaded({
        key,
        split: days.length === 0 ? { status: "too-new" } : { status: "ready", days, benchmarks: hasSector ? benchmarks : { market: benchmarks.market } },
      });
    };
    void load();
    const timer = isOpen ? setInterval(load, 61_000) : undefined;
    return () => {
      isCurrent = false;
      clearInterval(timer);
    };
  }, [key, isOpen]);

  return loaded.key === key ? loaded.split : { status: "loading" };
}
