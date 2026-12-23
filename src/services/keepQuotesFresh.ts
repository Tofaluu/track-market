// Refreshes quotes while the tab is visible: every 20 seconds while markets are open, once a minute otherwise.
import { store } from "../state";

const OPEN_MS = 20_000;
const CLOSED_MS = 60_000;
const CHECK_MS = 5_000;

export function keepQuotesFresh(): () => void {
  let lastAsked = 0;
  const check = () => {
    store.refreshMarketStatus();
    if (document.visibilityState !== "visible") return;
    if (Date.now() - lastAsked < (store.isMarketOpen.value ? OPEN_MS : CLOSED_MS)) return;
    lastAsked = Date.now();
    void store.syncQuotes();
  };
  check();
  const timer = setInterval(check, CHECK_MS);
  document.addEventListener("visibilitychange", check);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
  };
}
