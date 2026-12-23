export function HowItWorks({ showsLuck = false }: { showsLuck?: boolean }) {
  return (
    <details class="mt-3 text-xs text-ink-muted">
      <summary class="w-fit text-ink-subtle hover:text-ink">How is this worked out?</summary>
      <div class="mt-2 max-w-prose space-y-2 leading-relaxed">
        <p>
          <strong class="font-medium text-ink-soft">The market</strong> is how closely the stock usually follows the whole market, times what the market did.{" "}
          <strong class="font-medium text-ink-soft">The sector</strong> is the same for companies like it, beyond the market.{" "}
          <strong class="font-medium text-ink-soft">The company itself</strong> is what’s left.
        </p>
        <p>
          “Usually” is measured over the year of trading before each day. It shows what the stock moved with, not proof of why.{" "}
          <a href="https://github.com/Tofaluu/track-market/blob/main/docs/attribution.md" target="_blank" rel="noreferrer" class="text-ink-soft underline decoration-ink-faint underline-offset-[3px] hover:text-ink">
            The method and how well it holds up
          </a>
        </p>
        {showsLuck && (
          <p>
            <strong class="font-medium text-ink-soft">Chance</strong> compares what your companies added with how much they usually swing on their own. It
            treats every day as a fresh coin flip, which is roughly but not exactly true.
          </p>
        )}
      </div>
    </details>
  );
}
