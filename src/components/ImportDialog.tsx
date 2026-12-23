// Brings in the trades someone really made, from the file their broker exports.
import { useState } from "preact/hooks";
import { buildTrades, readTrades, withoutOverselling, type Imported } from "../importTrades";
import { formatPrice } from "../format";
import { adjustForSplits, dayOfTrade, settle } from "../ledger";
import { store } from "../state";
import { getStockExpectedCurrency } from "../stocks";
import { Dialog, DialogHeader } from "./Dialog";
import { shareCount } from "./TradeHistory";
import { btn, input, size } from "./ui";

const EXAMPLE = `Date,Symbol,Action,Quantity,Price,Currency
2025-03-04,NVDA,Buy,10,117.50,USD
2025-07-02,RY,Buy,25,180.20,CAD`;

export function ImportDialog() {
  const [text, setText] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [problem, setProblem] = useState("");
  const [included, setIncluded] = useState<Set<string>>(new Set());
  const [found, setFound] = useState<(Imported & { ignored: number; shorts: number; dates?: { example: string; dayFirst: boolean } }) | null>(null);
  const close = () => (store.isImportOpen.value = false);
  if (!store.isImportOpen.value) return null;

  const read = async (contents: string, dayFirst = false) => {
    setIsReading(true);
    setProblem("");
    try {
      const { rows, ignored, shorts, foreign, unclearDate } = readTrades(contents, dayFirst);
      const built = await buildTrades(rows);
      setIncluded(new Set());
      setFound({ ...built, skipped: [...foreign, ...built.skipped], ignored, shorts, dates: unclearDate ? { example: unclearDate, dayFirst } : undefined });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That file couldn’t be read.");
    }
    setIsReading(false);
  };
  const finish = async (adds: boolean) => {
    await store.importTrades({ trades: kept }, adds);
    setFound(null);
    setText("");
    close();
  };

  // One that's far from the day's price may be another company with the same letters, so it's left out unless ticked
  const chosen = found?.trades.filter((trade) => !trade.isFarOff || included.has(trade.id)) ?? [];
  const { kept, tooMany } = withoutOverselling(chosen, found?.splits ?? {});
  const farOff = found?.trades.filter((trade) => trade.isFarOff).length ?? 0;
  const canAdd = !store.isSample.value && !store.inAccount.value && store.trades.value.length > 0;
  const endsWith = found ? settle(adjustForSplits(kept, found.splits)).positions.filter((position) => position.quantity > 1e-3) : [];
  const flagged = found?.trades.filter((trade) => trade.warning) ?? [];

  return (
    <Dialog
      labelledBy="import-title"
      onClose={() => {
        setFound(null);
        setProblem("");
        close();
      }}
    >
      <DialogHeader id="import-title" title="Import your trades" onClose={() => { setFound(null); setProblem(""); close(); }} />
      {found ? (
        <div class="space-y-4 px-5 py-5 text-sm text-ink-muted">
          <p>
            <strong class="font-semibold text-ink">
              {found.trades.length} {found.trades.length === 1 ? "trade" : "trades"} in {new Set(found.trades.map((trade) => trade.symbol)).size}{" "}
              {new Set(found.trades.map((trade) => trade.symbol)).size === 1 ? "stock" : "stocks"}.
            </strong>{" "}
            {flagged.length > 0 ? `Check the ${flagged.length === 1 ? "one" : flagged.length} marked below first.` : found.skipped.length > 0 ? "Some lines couldn’t be used, so check what was left out." : "Every price is close to what the stock traded at that day."}
          </p>
          {found.dates && (
            <p>
              Dates like {found.dates.example} are read with the {found.dates.dayFirst ? "day" : "month"} first.{" "}
              <button type="button" disabled={isReading} onClick={() => void read(text, !found.dates!.dayFirst)} class="text-ink underline decoration-ink-faint underline-offset-[3px] hover:decoration-ink">
                Read the {found.dates.dayFirst ? "month" : "day"} first
              </button>
            </p>
          )}
          <div class="max-h-60 overflow-y-auto rounded-lg border border-line">
            <table class="w-full text-xs">
              <thead class="sr-only">
                <tr>
                  <th>Date</th>
                  <th>Trade</th>
                  <th>Price</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-line">
                {[...flagged, ...found.trades.filter((trade) => !trade.warning)].map((trade) => (
                  <tr key={trade.id}>
                    <td class="px-3 py-2 align-top whitespace-nowrap tabular-nums">{dayOfTrade(trade)}</td>
                    <td class="py-2 align-top text-ink-soft">
                      {trade.trade_type === "BUY" ? "Buy" : "Sell"} {shareCount(trade.quantity)} <span class="font-medium text-ink">{trade.symbol}</span>
                      <span class="text-ink-subtle"> {getStockExpectedCurrency(trade.symbol) === "CAD" ? "Canada" : "US"}</span>
                      {trade.warning && <span class="block text-down">{trade.warning}</span>}
                      {trade.isFarOff && (
                        <label class="mt-1 flex w-fit cursor-pointer items-center gap-1.5 text-ink-muted">
                          <input
                            type="checkbox"
                            checked={included.has(trade.id)}
                            onChange={(event) => {
                              const next = new Set(included);
                              if (event.currentTarget.checked) next.add(trade.id);
                              else next.delete(trade.id);
                              setIncluded(next);
                            }}
                          />
                          It’s the right stock, include it
                        </label>
                      )}
                    </td>
                    <td class="px-3 py-2 text-right align-top whitespace-nowrap tabular-nums">
                      {formatPrice(trade.paid)} {trade.currency}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {farOff > included.size && <p>{farOff - included.size === 1 ? "One trade is" : `${farOff - included.size} trades are`} left out, being too far from that day’s price. It may be another company.</p>}
          {tooMany.length > 0 && found.trades.length !== chosen.length && <p>Also left out: {tooMany.join(", ")}.</p>}
          {found.shorts > 0 && (
            <p>
              Left out {found.shorts} short {found.shorts === 1 ? "sale or buyback" : "sales and buybacks"}. TrackMarket only follows shares you own.
            </p>
          )}
          {(found.skipped.length > 0 || found.ignored > 0) && (
            <details open={found.skipped.length > 0}>
              <summary class="w-fit">
                Left out {found.skipped.length + found.ignored} {found.skipped.length + found.ignored === 1 ? "line" : "lines"}
              </summary>
              <ul class="mt-1 max-h-24 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs">
                {found.skipped.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
                {found.ignored > 0 && <li>{found.ignored} that weren’t completed buys or sells of a stock</li>}
              </ul>
            </details>
          )}
          {endsWith.length > 0 && (
            <p>
              <strong class="font-semibold text-ink">You’d own today:</strong>{" "}
              {endsWith.map((position) => `${shareCount(Math.round(position.quantity * 1e4) / 1e4)} ${position.symbol}`).join(", ")}. If your broker says otherwise, a trade is missing: go back and add it.
            </p>
          )}
          <p>{canAdd ? "Replace the portfolio you have here, or add to it if this is another account. " : "This replaces the portfolio you have here now. "}Money goes in on the days your trades needed it, and what you sold for stays as cash.</p>
          <div class="flex justify-end gap-2 border-t border-line pt-5">
            <button type="button" onClick={() => setFound(null)} class={`${btn.ghost} ${size.md}`}>
              Back
            </button>
            {canAdd && (
              <button type="button" disabled={kept.length === 0} onClick={() => void finish(true)} class={`${btn.secondary} ${size.md}`}>
                Add to mine
              </button>
            )}
            <button type="button" data-autofocus disabled={kept.length === 0} onClick={() => void finish(false)} class={`${btn.primary} ${size.md}`}>
              {canAdd ? "Replace" : "Import"}
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void read(text);
          }}
          class="space-y-4 px-5 py-5"
        >
          <p class="text-sm text-ink-muted">Export your trade history from your broker as a CSV, then choose or paste it. The file stays in this browser.</p>
          <input
            type="file"
            aria-label="CSV file"
            accept=".csv,.tsv,.txt,text/csv"
            data-autofocus
            onChange={async (event) => {
              const file = event.currentTarget.files?.[0];
              if (!file) return;
              const contents = await file.text();
              setText(contents);
              await read(contents);
            }}
            class="block w-full text-sm text-ink-muted file:mr-3 file:h-8 file:cursor-pointer file:rounded-md file:border file:border-line-strong file:bg-raised file:px-3 file:text-sm file:font-medium file:text-ink-soft hover:file:bg-raised-hover"
          />
          <textarea
            aria-label="Trades as CSV"
            rows={6}
            value={text}
            placeholder={EXAMPLE}
            onInput={(event) => setText(event.currentTarget.value)}
            spellcheck={false}
            class={`${input} resize-none py-2 text-xs leading-relaxed tabular-nums`}
          />
          {problem && (
            <p role="alert" class="text-sm text-down">
              {problem}
            </p>
          )}
          <button type="submit" disabled={!text.trim() || isReading} class={`${btn.primary} ${size.lg} w-full`}>
            {isReading ? "Looking up prices…" : "Read trades"}
          </button>
        </form>
      )}
    </Dialog>
  );
}
