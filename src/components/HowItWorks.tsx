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
          “Usually” is measured over the year of trading before each day. It shows what the stock moved with, not proof of why. A stock’s page follows its price; your portfolio counts dividends too. A new listing needs about six months of prices before its moves can be split. Tested on 76 companies, it accounts for 44.2% of the typical one’s daily movement; subtracting the index accounts for 11.5%.{" "}
          <a href="https://github.com/Tofaluu/track-market/blob/main/docs/attribution.md" target="_blank" rel="noreferrer" class="text-ink-soft underline decoration-ink-faint underline-offset-[3px] hover:text-ink">
            The method and how well it holds up
          </a>
        </p>
        {showsLuck && (
          <p>
            <strong class="font-medium text-ink-soft">Chance</strong> compares what your companies added on their own with how much that part swings from
            day to day. It says how often random days would add up to this much, not how likely you are to be skilled. Check often enough and luck will look like skill sooner or later, so the verdict asks for far more than that before it calls anything skill.
          </p>
        )}
      </div>
    </details>
  );
}
