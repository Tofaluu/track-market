// Reads the trade history a broker exports as CSV. Nothing in the file leaves the browser except the stock symbols,
// which are needed to look up prices.
import { adjustForSplits, inOrder, lowestCash, roundCents, signedShares, type Trade } from "./ledger";
import { lookup } from "./portfolioMove";
import { appSymbol, fetchDailyCloses, fetchDailyHistory, formatYahooSymbol } from "./services/yahooFinance";
import { getStockExpectedCurrency } from "./stocks";

export type ImportRow = {
  date: string;
  symbol: string;
  trade_type: Trade["trade_type"];
  quantity: number;
  /** In the stock's own currency. Without one, that day's closing price is used. */
  price?: number;
  currency?: string;
};

function cellsOf(text: string): string[][] {
  const firstLine = text.slice(0, text.indexOf("\n") + 1 || undefined);
  const separator = ["\t", ";", ","].find((mark) => firstLine.includes(mark)) ?? ",";
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const letter = text[i];
    const row = rows[rows.length - 1];
    if (letter === '"') {
      if (quoted && text[i + 1] === '"') row[row.length - 1] += text[i++];
      else quoted = !quoted;
    } else if (!quoted && letter === separator) row.push("");
    else if (!quoted && letter === "\n") rows.push([""]);
    else if (letter !== "\r") row[row.length - 1] += letter;
  }
  return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

const COLUMNS = {
  date: /^(trade|transaction|activity|execution)?[ _]?date$/i,
  symbol: /^(symbol|ticker|stock)$/i,
  action: /^(action|side|type|activity([ _](sub[ _]?)?type)?|transaction([ _](sub[ _]?)?type)?|buy\/sell)$/i,
  quantity: /^(quantity|qty|shares|units|filled[ _]?(qty|quantity))$/i,
  price: /^((unit|average|avg|fill|trade)?[ _.]*price([ _]per[ _]share)?|price \(.*\))$/i,
  currency: /^(currency|price[ _]currency|account[ _]currency)$/i,
  amount: /^((net|gross|total|net[ _]cash)[ _]?(amount|value)?|amount( \(.*\))?|value)$/i,
};

const numberIn = (cell = "") => {
  const text = cell.replace(/[$,\s]|[A-Z]{2,3}/gi, "");
  return text === "" ? NaN : Math.abs(Number(text.replace(/^\((.*)\)$/, "$1")));
};

/** `dayFirst` settles 05/02/2026, which could be either. */
function dateIn(cell: string, dayFirst: boolean): string | null {
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(cell);
  const slashed = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(cell);
  let [year, month, day] = iso ? iso.slice(1).map(Number) : slashed ? [Number(slashed[3]), Number(slashed[1]), Number(slashed[2])] : [0, 0, 0];
  if (slashed && dayFirst) [month, day] = [day, month];
  if (!year) {
    const parsed = new Date(cell);
    if (Number.isNaN(parsed.getTime())) return null;
    [year, month, day] = [parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate()];
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && year > 1980 ? date.toISOString().slice(0, 10) : null;
}

/** Picks the trades out of a broker's file. Throws a readable message when it isn't one. */
export function readTrades(text: string): { rows: ImportRow[]; ignored: number } {
  const cells = cellsOf(text.replace(/^\uFEFF/, ""));
  const headerAt = cells.findIndex((row) => row.some((cell) => COLUMNS.symbol.test(cell)) && row.some((cell) => COLUMNS.quantity.test(cell)));
  if (headerAt < 0) throw new Error("That file needs columns named Date, Symbol, Action and Quantity.");
  const header = cells[headerAt];
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([name, pattern]) => [name, header.findIndex((cell) => pattern.test(cell))])) as Record<keyof typeof COLUMNS, number>;
  // Some brokers split "Trade" and "BUY" over two type columns
  const actionColumns = header.flatMap((cell, i) => (COLUMNS.action.test(cell) ? [i] : []));
  if (at.date < 0) throw new Error("That file has no Date column.");
  if (actionColumns.length === 0) throw new Error("That file has no Action column saying which trades are buys and sells.");

  const body = cells.slice(headerAt + 1);
  const dayFirst = body.some((row) => Number(/^(\d{1,2})[-/]\d{1,2}[-/]\d{4}/.exec(row[at.date] ?? "")?.[1]) > 12);
  const rows = body.flatMap((row): ImportRow[] => {
    const action = actionColumns.map((i) => row[i] ?? "").join(" ");
    const trade_type = /\b(buy|bought|b)\b/i.test(action) ? "BUY" : /\b(sell|sold|s)\b/i.test(action) ? "SELL" : null;
    const date = dateIn(row[at.date] ?? "", dayFirst);
    const quantity = numberIn(row[at.quantity]);
    const symbol = (row[at.symbol] ?? "").toUpperCase().replace(/^(TSX|TSE|NYSE|NASDAQ):/, "");
    if (!trade_type || !date || !(quantity > 0) || !/^[A-Z0-9.^-]{1,12}$/.test(symbol)) return [];
    const price = numberIn(row[at.price]);
    const amount = numberIn(row[at.amount]);
    const currency = /\b(CAD|USD)\b/i.exec(row[at.currency] ?? "")?.[1].toUpperCase();
    return [{ date, symbol, trade_type, quantity, price: price > 0 ? price : amount > 0 ? amount / quantity : undefined, currency }];
  });
  if (rows.length === 0) throw new Error("No buys or sells were found in that file.");
  return { rows, ignored: body.length - rows.length };
}

const OLDEST_YEARS = 9;

/** The price a share changed hands at on a past day, in CAD and in that day's shares, or null when it isn't known. */
export async function pastPriceInCad(symbol: string, date: string, currency?: string): Promise<number | null> {
  const [history, rates] = await Promise.all([fetchDailyHistory(formatYahooSymbol(symbol, "", currency), "10y"), fetchDailyCloses("USDCAD=X", "10y")]);
  if (history.closes.length === 0 || rates.length === 0 || date < history.closes[0].date) return null;
  // Yahoo restates old prices in today's shares, so undo that
  const ratio = history.splits.filter((split) => split.date > date).reduce((product, split) => product * split.ratio, 1);
  const rate = getStockExpectedCurrency(symbol, "", currency) === "CAD" ? 1 : lookup(rates)(date);
  return roundCents(lookup(history.closes)(date) * ratio * rate);
}

export type Imported = { trades: Trade[]; startingCash: number; skipped: string[] };

/** Prices the rows in CAD and works out the cash the account must have started with to afford them. */
export async function buildTrades(rows: ImportRow[], now = new Date()): Promise<Imported> {
  const skipped = new Set<string>();
  const today = now.toISOString().slice(0, 10);
  const oldest = `${now.getFullYear() - OLDEST_YEARS}${today.slice(4)}`;
  const rates = await fetchDailyCloses("USDCAD=X", "10y");
  if (rates.length === 0) throw new Error("Past prices couldn’t be loaded. Try again in a moment.");

  const symbols = new Map<string, string>();
  const splits: Record<string, { date: string; ratio: number }[]> = {};
  for (const row of rows) {
    const key = `${row.symbol}|${row.currency ?? ""}`;
    if (symbols.has(key)) continue;
    const yahoo = row.symbol.includes(".") && !/\.(TO|V|NE|CN)$/.test(row.symbol) ? row.symbol.replace(".", "-") : row.symbol;
    symbols.set(key, row.currency === "CAD" ? appSymbol(/\.(TO|V|NE|CN)$/.test(yahoo) ? yahoo : `${yahoo}.TO`, true) : row.currency === "USD" ? appSymbol(yahoo, false) : yahoo);
  }
  const listed = new Set<string>();
  await Promise.all(
    [...new Set(symbols.values())].map(async (symbol) => {
      const history = await fetchDailyHistory(formatYahooSymbol(symbol), "10y");
      if (history.closes.length > 0) listed.add(symbol);
      splits[symbol] = history.splits;
    }),
  );

  const trades: Trade[] = [];
  for (const [i, row] of rows.entries()) {
    const symbol = symbols.get(`${row.symbol}|${row.currency ?? ""}`)!;
    if (!listed.has(symbol)) {
      skipped.add(`${row.symbol} (not found)`);
      continue;
    }
    if (row.date < oldest || row.date > today) {
      skipped.add(`${row.symbol} on ${row.date} (outside the past ${OLDEST_YEARS} years)`);
      continue;
    }
    const isCad = (row.currency ?? getStockExpectedCurrency(symbol)) === "CAD";
    const price = row.price === undefined ? await pastPriceInCad(symbol, row.date) : roundCents(row.price * (isCad ? 1 : lookup(rates)(row.date)));
    if (!price) {
      skipped.add(`${row.symbol} on ${row.date} (no price)`);
      continue;
    }
    trades.push({ id: `import-${i}`, created_at: `${row.date}T20:00:00.000Z`, symbol, trade_type: row.trade_type, quantity: row.quantity, price });
  }

  // A file that starts partway through can sell shares it never shows being bought
  const held = new Map<string, number>();
  const kept = inOrder(adjustForSplits(trades, splits)).flatMap((adjusted) => {
    const after = (held.get(adjusted.symbol) ?? 0) + signedShares(adjusted);
    if (after < -1e-6) {
      skipped.add(`${adjusted.symbol} (sold more than the file shows being bought)`);
      return [];
    }
    held.set(adjusted.symbol, after);
    return [trades.find((trade) => trade.id === adjusted.id)!];
  });
  if (kept.length === 0) throw new Error("None of those trades could be matched to a US or Canadian stock.");
  return { trades: kept, startingCash: roundCents(-lowestCash(kept, 0)), skipped: [...skipped] };
}
