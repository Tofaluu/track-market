import { useEffect, useState } from "preact/hooks";
import { loadSplit, type MoveSplit } from "../loadSplit";
import { store } from "../state";
import type { Stock } from "../stocks";

/** The split of every recent day of a stock, kept current while the market is open. */
export function useMoveSplit(stock: Stock, range: "2y" | "10y" = "2y"): MoveSplit {
  const key = `${stock.symbol}:${range}`;
  const [loaded, setLoaded] = useState<{ key: string; split: MoveSplit }>({ key: "", split: { status: "loading" } });
  const isOpen = store.isMarketOpen.value;

  useEffect(() => {
    let isCurrent = true;
    const load = async () => {
      const split = await loadSplit(stock, range);
      // A failed refresh keeps what is already on screen
      if (isCurrent) setLoaded((current) => (split.status === "failed" && current.key === key && current.split.status === "ready" ? current : { key, split }));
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
