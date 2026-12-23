// Whether the market is open, where the numbers come from and when they last arrived.
import { store } from "../state";

export function StatusBar() {
  const at = store.lastQuotesAt.value;
  const isOpen = store.isMarketOpen.value;
  return (
    <footer class="shrink-0 border-t border-line px-4 py-2.5 text-xs leading-[1.125rem] text-ink-subtle">
      <p class="flex items-center gap-1.5" role="status">
        <span class={`h-1.5 w-1.5 shrink-0 rounded-full ${isOpen ? "bg-up" : "bg-ink-faint"}`} aria-hidden="true" />
        {store.syncFailed.value
          ? "Prices aren’t updating. Trying again shortly."
          : at
            ? `Market ${isOpen ? "open" : "closed"}, prices from ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
            : "Getting prices…"}
      </p>
      <p>From Yahoo Finance. Not financial advice.</p>
    </footer>
  );
}
