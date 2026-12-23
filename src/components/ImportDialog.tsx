// Brings in the trades someone really made, from the file their broker exports.
import { useState } from "preact/hooks";
import { buildTrades, readTrades, type Imported } from "../importTrades";
import { store } from "../state";
import { Dialog, DialogHeader } from "./Dialog";
import { btn, input, size } from "./ui";

const EXAMPLE = `Date,Symbol,Action,Quantity,Price,Currency
2025-03-04,NVDA,Buy,10,117.50,USD
2025-07-02,RY,Buy,25,180.20,CAD`;

export function ImportDialog() {
  const [text, setText] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [problem, setProblem] = useState("");
  const [found, setFound] = useState<Imported | null>(null);
  const close = () => (store.isImportOpen.value = false);
  if (!store.isImportOpen.value) return null;

  const read = async (contents: string) => {
    setIsReading(true);
    setProblem("");
    try {
      setFound(await buildTrades(readTrades(contents).rows));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That file couldn’t be read.");
    }
    setIsReading(false);
  };
  const finish = async (imported: Imported) => {
    await store.importTrades(imported);
    setFound(null);
    setText("");
    close();
  };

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
              Found {found.trades.length} {found.trades.length === 1 ? "trade" : "trades"} in {new Set(found.trades.map((trade) => trade.symbol)).size} stocks.
            </strong>{" "}
            They replace the portfolio you have here now.
          </p>
          {found.skipped.length > 0 && (
            <div>
              <p>Left out:</p>
              <ul class="mt-1 max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5">
                {found.skipped.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}
          <div class="flex justify-end gap-2 border-t border-line pt-5">
            <button type="button" onClick={() => setFound(null)} class={`${btn.ghost} ${size.md}`}>
              Back
            </button>
            <button type="button" data-autofocus onClick={() => void finish(found)} class={`${btn.primary} ${size.md}`}>
              Import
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
          <p class="text-sm text-ink-muted">Choose the CSV of your trade history from your broker, or paste it. It stays in this browser.</p>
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
