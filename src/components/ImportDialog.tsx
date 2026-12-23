// Brings in the trades someone really made, from the file their broker exports.
import { useState } from "preact/hooks";
import { buildTrades, combine, readTrades, type Imported } from "../importTrades";
import { formatPrice } from "../format";
import { adjustForSplits, dayOfTrade, settle } from "../ledger";
import { store } from "../state";
import { formatYahooSymbol } from "../services/yahooFinance";
import { GONE } from "../stocks";
import { Dialog, DialogHeader } from "./Dialog";
import { shareCount } from "./TradeHistory";
import { btn, input, segment, segmented, size } from "./ui";

const EXAMPLE = `Date,Symbol,Action,Quantity,Price,Currency
2025-03-04,NVDA,Buy,10,117.50,USD
2025-07-02,RY,Buy,25,180.20,CAD`;

export function ImportDialog() {
  const [text, setText] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [problem, setProblem] = useState("");
  const [adds, setAdds] = useState(true);
  const [countsRepeats, setCountsRepeats] = useState(false);
  const [hasNames, setHasNames] = useState(false);
  const [included, setIncluded] = useState<Set<string>>(new Set());
  const [found, setFound] = useState<(Imported & { ignored: number; shorts: number; dates?: { example: string; dayFirst: boolean } }) | null>(null);
  const close = () => (store.isImportOpen.value = false);
  if (!store.isImportOpen.value) return null;

  const read = async (contents: string, dayFirst = false) => {
    setIsReading(true);
    setProblem("");
    try {
      const { rows, ignored, shorts, foreign, unread, unclearDate } = readTrades(contents, dayFirst);
      setHasNames(rows.some((row) => row.company));
      const built = await buildTrades(rows, new Date(), [...new Set(store.ownTrades.value.map((trade) => trade.symbol))]);
      setIncluded(new Set());
      setAdds(true);
      setCountsRepeats(false);
      setFound({ ...built, skipped: [...unread, ...foreign, ...built.skipped], ignored, shorts, dates: unclearDate ? { example: unclearDate, dayFirst } : undefined });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That file couldn’t be read.");
    }
    setIsReading(false);
  };
  const finish = async () => {
    await store.importTrades(combined.trades, combined.added, isAdding, missing);
    setFound(null);
    setText("");
    close();
  };

  // One that's far from the day's price may be another company with the same letters, so it's left out unless ticked
  const chosen = found?.trades.filter((trade) => !trade.isFarOff || included.has(trade.id)) ?? [];
  const farOff = found?.trades.filter((trade) => trade.isFarOff).length ?? 0;
  const canAdd = !store.inAccount.value && store.ownTrades.value.length > 0;
  const isAdding = canAdd && adds;
  const splits = { ...store.splits.value, ...found?.splits };
  const combined = combine(isAdding ? store.ownTrades.value : [], chosen, splits, countsRepeats);
  const endsWith = settle(adjustForSplits(combined.trades, splits)).positions.filter((position) => position.quantity > 1e-3);
  // A record without its failures looks better than it was, so these are remembered
  const missing = [...new Set([...(found?.unpriced ?? []), ...(found?.trades ?? []).filter((trade) => trade.isFarOff && !included.has(trade.id)).map((trade) => trade.symbol), ...combined.unmatched])];
  const leftOut = [...(found?.skipped ?? []), ...combined.leftOut];
  // Repeats and sales of shares nobody bought are named below instead
  const used = new Set(combined.trades.map((trade) => trade.id));
  const listed = found?.trades.filter((trade) => used.has(trade.id) || trade.isFarOff || trade.isTransfer) ?? [];
  const stockCount = new Set(listed.map((trade) => trade.symbol)).size;
  const flagged = listed.filter((trade) => trade.warning);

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
              {listed.length === 0 ? "Nothing new in that file." : `${listed.length} ${listed.length === 1 ? "trade" : "trades"} in ${stockCount} ${stockCount === 1 ? "stock" : "stocks"}.`}
            </strong>{" "}
            {listed.length === 0 ? "" : flagged.length > 0 ? `Check the ${flagged.length === 1 ? "one" : flagged.length} marked below first.` : leftOut.length > 0 ? "Some lines couldn’t be used, so check what was left out." : "Every price is close to what the stock traded at that day."}
          </p>
          {canAdd && (
            <div class={`${segmented} w-full`} role="group" aria-label="What to do with these trades">
              {[true, false].map((option) => (
                <button key={String(option)} type="button" aria-pressed={adds === option} onClick={() => setAdds(option)} class={`${segment(adds === option)} h-7 flex-1`}>
                  {option ? "Add to my portfolio" : "Replace it"}
                </button>
              ))}
            </div>
          )}
          {found.dates && (
            <p>
              Dates like {found.dates.example} are read with the {found.dates.dayFirst ? "day" : "month"} first.{" "}
              <button type="button" disabled={isReading} onClick={() => void read(text, !found.dates!.dayFirst)} class="text-ink underline decoration-ink-faint underline-offset-[3px] hover:decoration-ink">
                Read the {found.dates.dayFirst ? "month" : "day"} first
              </button>
            </p>
          )}
          {hasNames && <p>This file lists names, not letters, so check that each one is the right stock.</p>}
          <div class={`max-h-60 overflow-y-auto rounded-lg border border-line ${listed.length === 0 ? "hidden" : ""}`}>
            <table class="w-full text-xs">
              <thead class="sr-only">
                <tr>
                  <th>Date</th>
                  <th>Trade</th>
                  <th>Price</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-line">
                {[...flagged, ...listed.filter((trade) => !trade.warning)].map((trade) => (
                  <tr key={trade.id}>
                    <td class="px-3 py-2 align-top whitespace-nowrap tabular-nums">{dayOfTrade(trade)}</td>
                    <td class="py-2 align-top text-ink-soft">
                      {trade.isTransfer ? (trade.trade_type === "BUY" ? "Moved in" : "Moved out") : trade.trade_type === "BUY" ? "Buy" : "Sell"} {shareCount(trade.quantity)} <span class="font-medium text-ink">{trade.symbol.replace(GONE, "")}</span>
                      <span class="text-ink-subtle"> {/\.(TO|V|NE|CN)$/.test(formatYahooSymbol(trade.symbol)) ? "Canada" : "US"}</span>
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
          {combined.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
          {isAdding && combined.repeats > 0 && (
            <div>
              <p>{combined.repeats === 1 ? "One trade is" : `${combined.repeats} trades are`} already in your portfolio, so {combined.repeats === 1 ? "it isn’t" : "they aren’t"} counted again.</p>
              <label class="mt-1 flex w-fit cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={countsRepeats} onChange={(event) => setCountsRepeats(event.currentTarget.checked)} />
                This is another account, count {combined.repeats === 1 ? "it" : "them"} too
              </label>
            </div>
          )}
          {found.shorts > 0 && (
            <p>
              Left out {found.shorts} short {found.shorts === 1 ? "sale or buyback" : "sales and buybacks"}. TrackMarket only follows shares you own.
            </p>
          )}
          {(leftOut.length > 0 || found.ignored > 0) && (
            <details open={leftOut.length > 0}>
              <summary class="w-fit">
                Left out {leftOut.length + found.ignored} {leftOut.length + found.ignored === 1 ? "line" : "lines"}
              </summary>
              <ul class="mt-1 max-h-24 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs">
                {leftOut.map((reason) => (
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
          <p>{!canAdd && "This replaces the portfolio you have here now. "}Money goes in on the days your trades needed it, and what you sold for stays as cash.</p>
          <div class="flex justify-end gap-2 border-t border-line pt-5">
            <button type="button" onClick={() => setFound(null)} class={`${btn.ghost} ${size.md}`}>
              Back
            </button>
            <button type="button" data-autofocus disabled={combined.added === 0} onClick={() => void finish()} class={`${btn.primary} ${size.md}`}>
              {isAdding ? "Add" : canAdd ? "Replace" : "Import"}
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
          <p class="text-sm text-ink-muted">Export your trade history from your broker as a CSV, then choose or paste it. The file stays in this browser{store.ownsAccount.value && ", and the trades are saved to your account"}.</p>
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
