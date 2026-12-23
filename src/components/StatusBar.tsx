// Footer: where the numbers come from and when they last arrived.
import { store } from "../state";

export function StatusBar() {
  const at = store.lastQuotesAt.value;
  return (
    <footer class="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-line bg-surface px-4 text-xs text-ink-subtle">
      <span class="truncate" role="status">
        {store.syncFailed.value
          ? "Prices aren’t updating. Trying again shortly."
          : at
            ? `Prices from Yahoo Finance, updated ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
            : "Getting prices…"}
      </span>
      <span class="hidden shrink-0 sm:inline">Paper money only. Not financial advice.</span>
    </footer>
  );
}
