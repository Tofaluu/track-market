// Reads the trade history a broker exports as CSV. Nothing in the file leaves the browser except the stock symbols,
// which are needed to look up prices.
import { adjustForSplits, inOrder, roundPrice, signedShares, type Trade } from "./ledger";
import { lookup } from "./portfolioMove";
import { appSymbol, searchListings, fetchDailyCloses, fetchDailyHistory, fetchAllSplits, formatYahooSymbol, type StockSplit } from "./services/yahooFinance";
import { GONE, getStockExpectedCurrency, type Currency } from "./stocks";

export type ImportRow = {
  date: string;
  symbol: string;
  trade_type: Trade["trade_type"];
  quantity: number;
  /** In `currency`, when the file has them. Without a price, that day's close is used. */
  price?: number;
  currency?: Currency;
  /** What the broker charged for the whole trade, when that isn't in the price already */
  fee?: number;
  /** Shares moved in from another broker (a BUY) or out to one (a SELL). What they cost there isn't known. */
  isTransfer?: boolean;
  /** Given by an employer, or handed out in a merger or spin-off, rather than bought */
  isGrant?: boolean;
  /** TrackMarket's own file marks trades that were entered long after their dates */
  isHindsight?: boolean;
  /** What the file calls it, when it lists names instead of letters */
  company?: string;
};

function cellsOf(text: string): { rows: string[][]; separator: string } {
  const lines = text.split("\n").slice(0, 30).join("\n");
  const separator = ["\t", ";", ","].map((mark) => ({ mark, count: lines.split(mark).length })).sort((a, b) => b.count - a.count)[0].mark;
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
  return { rows: rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean)), separator };
}

// What brokers call each column. Where a file has several, the name listed first wins.
const COLUMNS = {
  date: ["trade date", "transaction date", "date/time", "filled time", "run date", "activity date", "execution date", "date", "time", "settlement date"],
  symbol: ["symbol", "ticker", "symbol/cusip", "symbol/cusip #", "instrument", "stock"],
  action: ["action", "buy/sell", "side", "trans code", "transaction type", "activity sub type", "activity type", "activity", "type", "transaction"],
  quantity: ["filled", "filled qty", "filled quantity", "quantity", "qty", "shares", "no. of shares", "units"],
  price: ["avg price", "average price", "fill price", "t. price", "trade price", "unit price", "price per share", "price / share", "price ($)", "price", "share price"],
  currency: ["price currency", "currency (price / share)", "currency primary", "currency"],
  amount: ["net amount", "net cash amount", "amount ($)", "amount", "gross amount", "proceeds", "total amount", "value"],
  status: ["status"],
  /** Interactive Brokers marks each trade as opening or closing a position */
  code: ["code", "open/closeindicator", "open/close"],
  kind: ["asset category", "asset class", "instrument type"],
  detail: ["data discriminator", "level of detail"],
};
type Column = keyof typeof COLUMNS;
const DESCRIPTIONS = ["activity description", "transaction description", "description", "security description", "security", "security name"];
/** Every one of these counts, since some brokers list several */
const FEES = ["commission", "commission ($)", "commissions", "fees ($)", "fees", "fee", "fees & comm", "fees & commissions", "comm/fee", "ib commission", "commission fees", "commission/fees", "commissions and fees", "commission and fees"];
/** So "Trade Date", "trade_date" and "TradeDate" are one name */
const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9$]/g, "");

/** 1,234.50 and 1.234,50 are the same number, written on different sides of the Atlantic. */
function numberIn(cell = "", commaIsDecimal = false): number {
  let text = cell.replace(/[^\d.,-]/g, "");
  if (!/\d/.test(text)) return NaN;
  const [comma, dot] = [text.lastIndexOf(","), text.lastIndexOf(".")];
  const isDecimalComma = comma > dot && (dot >= 0 || commaIsDecimal || !/,\d{3}$/.test(text));
  text = isDecimalComma ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  return Number(text) * (/^\(.*\)$/.test(cell) ? -1 : 1);
}

const NUMERIC_DATE = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})\b/;

/** `dayFirst` settles 05/02/2026, which could be either. */
function dateIn(cell: string, dayFirst: boolean): string | null {
  const iso = /^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})(?!\d)/.exec(cell) ?? /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(cell);
  const numeric = NUMERIC_DATE.exec(cell);
  let [year, month, day] = iso ? iso.slice(1).map(Number) : numeric ? [Number(numeric[4]) % 2000 + 2000, Number(numeric[1]), Number(numeric[3])] : [0, 0, 0];
  if (numeric && (dayFirst || numeric[2] === ".")) [month, day] = [day, month];
  if (!year) {
    const parsed = new Date(cell);
    if (Number.isNaN(parsed.getTime())) return null;
    [year, month, day] = [parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate()];
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && year > 1980 ? date.toISOString().slice(0, 10) : null;
}

/** Selling borrowed shares, and buying them back. */
const SHORT = /^short$|\b(sell short|sold short|short sell|short sale|buy to cover|bought to cover|cover short|sell to open|buy to close)\b/i;

const CANCEL = /\b(cancel(led|ed)?|cxl|reversal|reversed)\b/i;
/** Words, or the codes Robinhood (ACATI, ACATO) and Questrade (TF6) use. It has to come first: "YOU SOLD ENERGY TRANSFER LP" is a sale. */
const TRANSFER = /^((incoming|outgoing|internal|account|asset|share|stock|security|securities|full|partial|customer|acat) )*(transfer(s|red)?|acat[a-z]*|tf[io6]n?|journal(l?ed)?)\b/i;
/** Without a word for the direction, the shares' sign says it */
function transferSide(action: string, quantity: number): Trade["trade_type"] {
  if (/\b(in|incoming|received|acati|tfin?)\b/i.test(action)) return "BUY";
  if (/\b(out|outgoing|delivered|acato)\b/i.test(action)) return "SELL";
  return quantity < 0 ? "SELL" : "BUY";
}

/** Shares handed out in a merger or spin-off, as brokers and Robinhood's codes put it */
const HANDED_OUT = /^(soff|mrgs)$|\bspin-?\s?off\b|\bmerger\b/i;
/** Shares taken away for cash when a company is bought */
const BOUGHT_OUT = /\b(merger|tender|buy-?out|acquisition|takeover|redemption)\b/i;
const GRANT = /\b(stock plan activity|restricted stock|rsus?|vest(ed|ing)?|(stock|share) (award|grant))\b/i;
/** Lines that mention shares without moving any */
const NOT_SHARES = /^(spl|spr|cdiv|mdiv|slip|dtax|afee)$|\b(divid|interest|split|tax|fee|adr|credit|lending|lent|option|assigned|exercis|deposit|withdraw|cash|margin)/i;

/** Whichever word comes first decides, so a sale of "HUBBELL INC CLASS B" stays a sale. */
function sideOf(action: string): Trade["trade_type"] | null {
  if (/^(b|bot)$/i.test(action)) return "BUY";
  if (/^(s|sld)$/i.test(action)) return "SELL";
  const word = /\b(buy|bought|purchased?|reinvest shares|reinvestment|sell|sold|sale)\b/i.exec(action.replace(/_/g, " "))?.[1];
  return word ? (/^s/i.test(word) ? "SELL" : "BUY") : null;
}

/** Stands in for the letters until buildTrades has looked the name up */
const NAMED = "NAMED";
/** Names what the likeliest header line lacks. */
function missingColumn(cells: string[][]): string {
  const has = (row: string[], column: Column) => row.some((cell) => COLUMNS[column].some((name) => squash(name) === squash(cell)));
  const needed = [["Date", "date"], ["Symbol", "symbol"], ["Quantity", "quantity"]] as const;
  const lacks = cells.map((row) => needed.filter(([, column]) => !has(row, column))).sort((a, b) => a.length - b.length)[0];
  return lacks?.length === 1 ? `That file has no ${lacks[0][0]} column.${lacks[0][0] === "Symbol" ? " Add one with each stock’s letters, like RY or NVDA." : ""}` : "That file needs columns named Date, Symbol, Action and Quantity.";
}

/** Picks the trades out of a broker's file. Throws a readable message when it isn't one. */
/** `readsDayFirst` settles dates like 04/03/2025 when nothing else in the file does. */
/** Wealthsimple's monthly statement keeps the stock and the shares inside a sentence: "NVDA - NVIDIA Corp: Bought 2.0000 shares (executed at 2025-03-04)". */
const SENTENCE = /^([A-Z][A-Z0-9.-]{0,9}) - .*?: (Bought|Sold) ([\d,.]+) shares?\b(?:.*?executed at (\d{4}-\d\d-\d\d))?/i;
function fromSentences(cells: string[][]): string[][] {
  const headerAt = cells.findIndex((row) => ["date", "description", "amount"].every((name) => row.some((cell) => squash(cell) === name)));
  const header = cells[headerAt]?.map(squash) ?? [];
  if (headerAt < 0 || header.includes("symbol") || header.includes("quantity")) return cells;
  const [date, description, amount, currency] = ["date", "description", "amount", "currency"].map((name) => header.indexOf(name));
  const trades = cells.slice(headerAt + 1).map((row) => ({ row, found: SENTENCE.exec(row[description] ?? "") }));
  if (!trades.some(({ found }) => found)) return cells;
  return [
    ["Date", "Symbol", "Action", "Quantity", "Amount", "Currency"],
    ...trades.map(({ row, found }) => (found ? [found[4] ?? row[date], found[1], found[2], found[3], row[amount] ?? "", row[currency] ?? ""] : [row[date] ?? "", "", row[description] ?? "", "", "", ""])),
  ];
}

/** Interactive Brokers lists shares moved between brokers in a table of their own. */
function movedIn(cells: string[][], dayFirst: boolean): ImportRow[] {
  const header = cells.find((row) => row[0] === "Transfers" && row[1] === "Header")?.map(squash);
  if (!header) return [];
  const [kind, currency, symbol, date, direction, quantity] = ["assetcategory", "currency", "symbol", "date", "direction", "qty"].map((name) => header.indexOf(name));
  return cells.flatMap((row): ImportRow[] => {
    if (row[0] !== "Transfers" || row[1] !== "Data" || !/^stocks?$/i.test(row[kind] ?? "")) return [];
    const [day, shares] = [dateIn(row[date] ?? "", dayFirst), Math.abs(numberIn(row[quantity]))];
    if (!day || !(shares > 0) || !/^(in|out)$/i.test(row[direction] ?? "") || !/^(CAD|USD)$/.test(row[currency] ?? "")) return [];
    return [{ date: day, symbol: row[symbol].toUpperCase().replace(/[ /]/, "."), trade_type: /^in$/i.test(row[direction]) ? "BUY" : "SELL", quantity: shares, currency: row[currency] as Currency, isTransfer: true }];
  });
}

export function readTrades(text: string, readsDayFirst = false): { rows: ImportRow[]; ignored: number; shorts: number; foreign: string[]; unread: string[]; unclearDate?: string } {
  const { rows: table, separator } = cellsOf(text.replace(/^\uFEFF/, ""));
  const cells = fromSentences(table);
  const find = (header: string[], column: Column) => {
    const names = header.map(squash);
    return COLUMNS[column].map((name) => names.indexOf(squash(name))).find((at) => at >= 0) ?? -1;
  };
  // Some files list what you hold before what you traded, so a table without dates isn't the one
  const isTable = (row: string[]) => find(row, "symbol") >= 0 && find(row, "quantity") >= 0;
  const isNamedTable = (row: string[]) => row.some((cell) => DESCRIPTIONS.includes(cell.trim().toLowerCase())) && find(row, "quantity") >= 0 && find(row, "date") >= 0;
  const withLetters = cells.findIndex((row) => isTable(row) && find(row, "date") >= 0);
  const headerAt = withLetters >= 0 ? withLetters : cells.findIndex(isNamedTable);
  if (headerAt < 0) throw new Error(cells.some(isTable) ? "That file has no Date column." : missingColumn(cells));
  const header = cells[headerAt];
  const at = Object.fromEntries((Object.keys(COLUMNS) as Column[]).map((column) => [column, find(header, column)])) as Record<Column, number>;

  // Interactive Brokers puts every kind of table in one file and labels each line with its table
  const isStatement = header[1] === "Header";
  const body = cells.slice(headerAt + 1).filter((row) => !isStatement || (row[0] === header[0] && row[1] === "Data"));
  // Some brokers split "Trade" and "BUY" over two type columns
  const named = (names: string[]) => header.flatMap((cell, i) => (names.some((name) => squash(name) === squash(cell)) ? [i] : []));
  const actionColumns = named(COLUMNS.action).length > 0 ? named(COLUMNS.action) : named(DESCRIPTIONS);
  const describedIn = named(DESCRIPTIONS);
  // Others give no action, but show shares sold as negative
  const isSigned = actionColumns.length === 0 && body.some((row) => numberIn(row[at.quantity]) < 0);
  if (actionColumns.length === 0 && !isSigned && !isStatement) throw new Error("That file has no Action column saying which trades are buys and sells.");

  // Interactive Brokers can list an order, the trades that filled it and the lots it closed, which are all the same shares
  const details = body.map((row) => squash(row[at.detail] ?? ""));
  const detail = ["order", "trade", "execution"].find((name) => details.includes(name));

  const numericDates = body.map((row) => NUMERIC_DATE.exec(row[at.date] ?? "")).filter((match) => match !== null && match[2] !== ".") as RegExpExecArray[];
  const isDayFirst = numericDates.some((match) => Number(match[1]) > 12);
  const isUnclear = !isDayFirst && !numericDates.some((match) => Number(match[3]) > 12);
  const unclearDate = isUnclear ? numericDates.find((match) => match[1] !== match[3])?.[0] : undefined;
  const dayFirst = isDayFirst || (unclearDate !== undefined && readsDayFirst);
  const feeColumns = header.flatMap((cell, i) => (FEES.some((name) => squash(name) === squash(cell)) ? [i] : []));
  let shorts = 0;
  /** Shares borrowed and sold, less the ones the file says were bought back */
  const shorted: { date: string; symbol: string; shares: number }[] = [];
  const nameAt = at.symbol < 0 ? describedIn[0] : -1;
  const foreign = new Set<string>();
  const unread: string[] = [];
  const cancelled: ImportRow[] = [];
  const rows = body.flatMap((row, i): ImportRow[] => {
    if (detail && details[i] !== detail) return [];
    const cell = (column: Column) => row[at[column]] ?? "";
    const number = (column: Column) => numberIn(cell(column), separator === ";");
    if (/cancel|reject|expired|pending|fail/i.test(cell("status")) || (cell("kind") && !/^(stocks?|stk|equity|etf)$/i.test(cell("kind")))) return [];
    const quantity = Math.abs(number("quantity"));
    const short = actionColumns.map((at) => (row[at] ?? "").replace(/_/g, " ")).find((action) => SHORT.test(action));
    if (short !== undefined) {
      shorts++;
      const day = dateIn(cell("date").replace(/^.* as of /i, ""), dayFirst);
      if (day && quantity > 0) shorted.push({ date: day, symbol: cell("symbol").toUpperCase(), shares: /cover|to close/i.test(short) ? -quantity : quantity });
      return [];
    }
    // Merrill leaves the type blank and starts the description with it
    const says = actionColumns.some((at) => row[at]?.trim()) ? actionColumns : [...actionColumns, ...describedIn];
    const actions = says.map((at) => (row[at] ?? "").replace(/_/g, " "));
    const isTransfer = actions.some((action) => TRANSFER.test(action)) && !actions.some((action) => /^(you )?(buy|bought|sell|sold)\b/i.test(action));
    const isGrant = actions.some((action) => GRANT.test(action) || (HANDED_OUT.test(action) && number("quantity") > 0)) && actions.every((action) => sideOf(action) === null);
    const isBoughtOut = !isTransfer && number("quantity") < 0 && Math.abs(number("amount")) > 0 && actions.some((action) => BOUGHT_OUT.test(action)) && actions.every((action) => sideOf(action) === null);
    const trade_type = isBoughtOut ? "SELL" : isTransfer || isGrant ? transferSide(actions.join(" "), number("quantity")) : actionColumns.length === 0 ? (number("quantity") < 0 ? "SELL" : "BUY") : (says.map((i) => sideOf(row[i] ?? "")).find((side) => side !== null) ?? null);
    // Schwab writes the day it settled first: "07/02/2025 as of 07/01/2025"
    const date = dateIn(cell("date").replace(/^.* as of /i, ""), dayFirst);
    const company = nameAt < 0 ? undefined : row[nameAt]?.trim();
    if (company && /\b(call|put)s?\b.*\d/i.test(company)) return [];
    const symbol = company ? NAMED : cell("symbol").toUpperCase().replace(/^(TSX|TSE|NYSE|NASDAQ):/, "").replace(/^\./, "").replace(/[ /]/, ".").replace(/^DLR[.-]U(\.TO)?$/, "DLR.U");
    // Money-market funds are where brokers park cash, not something anyone picked
    if (/^[A-Z]{3}XX$/.test(symbol)) return [];
    // The option's own name, as in GM250321C50 or GM 250321C00050000
    const option = /^-?([A-Z]{1,6})\s*\d{6}[CP]\d/.exec(cell("symbol").trim().toUpperCase())?.[1];
    if (option && date) {
      unread.push(`${quantity || ""} ${option} option${quantity === 1 ? "" : "s"} on ${date} (only shares are covered)`.trim());
      return [];
    }
    if (!trade_type && !company && date && quantity > 0 && /^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol) && !actions.some((action) => NOT_SHARES.test(action)) && actions.some(Boolean)) {
      unread.push(`${quantity} ${symbol}${actions.some((action) => /^(bto|sto|btc|stc|oexp|oasgn|oexcs|oca)$/i.test(action)) ? " option" : ""} on ${date} (“${actions.find(Boolean)}” isn’t something TrackMarket can read)`);
      return [];
    }
    if (!trade_type || !date || !(quantity > 0) || !/^[A-Z0-9.^-]{1,12}$/.test(symbol)) return [];
    if (/^[A-Z]{3}$/i.test(cell("currency")) && !/^(CAD|USD)$/i.test(cell("currency"))) {
      foreign.add(`${symbol} (bought in ${cell("currency").toUpperCase()}, and only US and Canadian listings are covered)`);
      return [];
    }
    // Opening with a sale, or closing with a purchase, is a short
    const codes = cell("code").toUpperCase().split(/[;, ]+/);
    const [opens, closes] = [codes.some((code) => /^O(PEN)?$/.test(code)), codes.some((code) => /^C(LOSE)?$/.test(code))];
    if (trade_type === "SELL" ? opens && !closes : closes && !opens) {
      shorts++;
      return [];
    }
    const price = Math.abs(number("price"));
    const amount = Math.abs(number("amount"));
    const currency = /\b(CAD|USD)\b/i.exec(cell("currency"))?.[1].toUpperCase() as Currency | undefined;
    // DLR and DLR.U are the same shares in two currencies: people buy one and sell the other to change money
    const isDollars = symbol === "DLR.U";
    if (isTransfer) return [{ date, symbol, trade_type, quantity, currency, isTransfer, ...(company && { company }) }];
    if (isGrant) return [{ date, symbol, trade_type, quantity, currency, isGrant, ...(company && { company }) }];
    // A price worked out from the total has the fee in it already
    const listedFee = price > 0 ? feeColumns.reduce((sum, i) => sum + Math.abs(numberIn(row[i], separator === ";") || 0), 0) : 0;
    // Some brokers only show the fee by adding it to the total. A total far off is in another currency.
    const hidden = (amount - quantity * price) * (trade_type === "BUY" ? 1 : -1);
    const fee = listedFee === 0 && price > 0 && amount > 0 && hidden >= 0.01 && hidden <= 30 && hidden <= amount * 0.15 ? hidden : listedFee;
    if (actionColumns.some((at) => CANCEL.test(row[at] ?? ""))) {
      cancelled.push({ date, symbol: isDollars ? "DLR.TO" : symbol, trade_type, quantity });
      return [];
    }
    return [
      {
        date,
        symbol: isDollars ? "DLR.TO" : symbol,
        trade_type,
        quantity,
        price: price > 0 ? price : amount > 0 ? amount / quantity : undefined,
        currency: isDollars ? "USD" : currency,
        ...(fee > 0 && { fee }),
        ...(company && { company }),
        ...(header.some((name, i) => squash(name) === squash("Entered later") && /^yes$/i.test(row[i] ?? "")) && { isHindsight: true }),
      },
    ];
  });
  // A cancellation takes back one trade: the last one like it up to that day
  for (const { date, symbol, trade_type, quantity } of cancelled) {
    const alike = rows.filter((row) => row.symbol === symbol && row.trade_type === trade_type && row.quantity === quantity && row.date <= date);
    const last = alike.sort((a, b) => a.date.localeCompare(b.date)).pop();
    if (last) rows.splice(rows.indexOf(last), 1);
  }
  // Buying back what was sold short closes it, whatever the broker calls it
  for (const { symbol } of shorted) {
    let open = 0;
    const moves = [...shorted.filter((move) => move.symbol === symbol).map((move) => ({ ...move, row: null })), ...rows.filter((row) => row.symbol === symbol && row.trade_type === "BUY").map((row) => ({ date: row.date, shares: 0, row }))];
    for (const { shares, row } of moves.sort((a, b) => a.date.localeCompare(b.date) || (a.row ? 1 : -1))) {
      open = Math.max(0, open + shares);
      if (!row || open < 1e-6) continue;
      const covered = Math.min(open, row.quantity);
      open -= covered;
      shorts++;
      if (covered >= row.quantity - 1e-6) rows.splice(rows.indexOf(row), 1);
      else {
        // It bought more than it owed, and the rest are shares to keep
        shorts--;
        if (row.fee) row.fee *= (row.quantity - covered) / row.quantity;
        row.quantity -= covered;
      }
    }
    shorted.splice(0, shorted.length, ...shorted.filter((move) => move.symbol !== symbol));
  }
  if (isStatement && header[0] !== "Transfers") rows.push(...movedIn(cells, dayFirst));
  if (rows.length === 0) throw new Error("No buys or sells were found in that file.");
  return { rows, ignored: cells.length - headerAt - 1 - rows.length - shorts - foreign.size - unread.length, shorts, foreign: [...foreign], unread, unclearDate };
}

const OLDEST_YEARS = 9;
type History = Awaited<ReturnType<typeof fetchDailyHistory>>;

/** What a share cost at the close on a day, or on the last trading day before it, in the shares of that day. */
function closeOn(history: History, date: string): { date: string; price: number } | null {
  if (history.closes.length === 0 || date < history.closes[0].date) return null;
  const day = history.closes.reduce((found, close) => (close.date <= date ? close : found), history.closes[0]);
  // Yahoo restates old prices in today's shares, so undo that
  const ratio = [...history.splits, ...history.spinOffs].filter((split) => split.date > day.date).reduce((product, split) => product * split.ratio, 1);
  return { date: day.date, price: day.close * ratio };
}

export type PastPrice = { date: string; price: number; usd: number };

/** The price a share closed at on a past day, in both currencies, or null when it isn't known. */
export async function pastPrice(symbol: string, date: string, currency?: string): Promise<PastPrice | null> {
  const [history, rates] = await Promise.all([fetchDailyHistory(formatYahooSymbol(symbol, "", currency), "10y"), fetchDailyCloses("USDCAD=X", "10y")]);
  const close = closeOn(history, date);
  if (!close || rates.length === 0) return null;
  return { date: close.date, ...inBoth(close.price, getStockExpectedCurrency(symbol, "", currency), lookup(rates)(close.date)) };
}

const inBoth = (price: number, currency: Currency, usdToCad: number) =>
  currency === "USD" ? { price: price * usdToCad, usd: price } : { price: roundPrice(price), usd: price / usdToCad };

/** `warning` marks a row worth a second look before importing it. */
export type ImportedTrade = Trade & { currency: Currency; paid: number; warning?: string; /** So far from the day's price that it may be another company */ isFarOff?: boolean };
export type Imported = { trades: ImportedTrade[]; skipped: string[]; /** Companies with no prices any more */ unpriced: string[]; splits: Record<string, StockSplit[]> };

/** One listing a symbol could mean, and the currency its prices would be in. */
type Candidate = { symbol: string; priced: Currency };

// Fidelity leaves out the mark between a symbol and its class
const SHARE_CLASSES: Record<string, string> = { BRKA: "BRK-A", BRKB: "BRK-B", BFA: "BF-A", BFB: "BF-B", HEIA: "HEI-A", LENB: "LEN-B" };

/** Companies that changed their letters, and the day they did. Yahoo keeps the whole history under the new ones. */
const RENAMED: Record<string, [symbol: string, on: string]> = {
  FB: ["META", "2022-06-09"], SQ: ["XYZ", "2025-01-21"], ANTM: ["ELV", "2022-06-28"], UTX: ["RTX", "2020-04-03"], PCLN: ["BKNG", "2018-02-27"],
  FI: ["FISV", "2025-11-11"], ABC: ["COR", "2023-08-30"], NLOK: ["GEN", "2022-11-08"], WLTW: ["WTW", "2022-01-10"], SPLG: ["SPYM", "2025-10-31"], MMC: ["MRSH", "2026-01-14"], AMRK: ["GOLD", "2025-12-02"], GOLD: ["B", "2025-05-09"], BLL: ["BALL", "2022-05-10"], PKI: ["RVTY", "2023-05-16"],
  GPS: ["GAP", "2024-08-22"], FLT: ["CPAY", "2024-03-25"], LB: ["BBWI", "2021-08-03"], PEAK: ["DOC", "2024-03-04"], HCP: ["DOC", "2019-11-05"], RE: ["EG", "2023-07-10"], HFC: ["DINO", "2022-03-15"],
  CTL: ["LUMN", "2020-09-18"], HRS: ["LHX", "2019-07-01"], BBT: ["TFC", "2019-12-09"], TMK: ["GL", "2019-08-09"], ADS: ["BFH", "2022-04-04"], FBHS: ["FBIN", "2022-12-15"], NYCB: ["FLG", "2024-10-28"],
  ZI: ["GTM", "2025-05-14"], "RDS.A": ["SHEL", "2022-01-31"], TOT: ["TTE", "2021-06-11"], ARNC: ["HWM", "2020-04-01"], JEC: ["J", "2019-12-10"], SYMC: ["GEN", "2019-11-05"],
};
/** The same, for companies whose letters changed in Toronto too */
const RENAMED_BOTH: Record<string, [symbol: string, on: string]> = { "BAM.A": ["BN", "2022-12-12"], BAM: ["BN", "2022-12-12"], SNC: ["ATRL", "2023-09-18"], VRX: ["BHC", "2018-07-16"] };
const nowCalled = (row: ImportRow): ImportRow => {
  const exchange = /\.TO$/.exec(row.symbol)?.[0] ?? "";
  const [both, since] = RENAMED_BOTH[row.symbol.slice(0, row.symbol.length - exchange.length).replace("-", ".")] ?? [];
  if (both && since && row.date < since) return { ...row, symbol: both + exchange };
  const [symbol, on] = RENAMED[row.symbol] ?? [];
  return symbol && on && row.date < on && row.currency !== "CAD" ? { ...row, symbol } : row;
};

function candidatesFor({ symbol, currency }: ImportRow): Candidate[] {
  const isMarked = /\.(TO|VN?|NE|CN)$/.test(symbol);
  // Yahoo writes share classes with a dash: BRK-B
  const yahoo = isMarked ? symbol.replace(/\.VN$/, ".V").replace(/\.(?=.*\.)/g, "-") : (SHARE_CLASSES[symbol] ?? symbol.replace(".", "-"));
  const canadian = appSymbol(isMarked ? yahoo : `${yahoo}.TO`, true);
  const american = appSymbol(yahoo, false);
  const native = getStockExpectedCurrency(canadian);
  if (isMarked) return [{ symbol: canadian, priced: currency ?? native }];
  // A Canadian broker can report a US stock in Canadian dollars
  if (currency === "CAD") return [{ symbol: canadian, priced: "CAD" }, { symbol: american, priced: "CAD" }];
  if (currency === "USD") return [{ symbol: american, priced: "USD" }, { symbol: canadian, priced: "USD" }];
  return [{ symbol: american, priced: "USD" }, { symbol: canadian, priced: native }];
}

/** Words that say what kind of share it is, not whose */
const SHARE_WORDS = /\b(class [a-z]|cl-? ?[a-z]|com(mon)?( (stock|shares?))?|ordinary|ord|sub(ordinate)?( vtg| voting)?|svs?|mv|shs|shares|units?|new|inc|corp(oration)?|ltd|limited|co|plc|adr|n\/a)\b\.?/gi;

/** How statements shorten company names, which Yahoo's search doesn't follow */
const SHORTENED: Record<string, string> = {
  CDN: "Canadian", NATL: "National", INTL: "International", RES: "Resources", RLWY: "Railway", RY: "Railway", BK: "Bank", FINL: "Financial", GRP: "Group", HLDGS: "Holdings", HLDG: "Holding", AMER: "America",
  COMMS: "Communications", PIPELN: "Pipeline", UTD: "United", SVCS: "Services", SVC: "Service", PPTYS: "Properties", MTRS: "Motors", MTR: "Motor", ENGY: "Energy", PWR: "Power", LABS: "Laboratories", PHARMA: "Pharmaceuticals", INDS: "Industries", MGMT: "Management", TR: "Trust",
};
const inFull = (name: string) => name.split(" ").map((word) => SHORTENED[word.toUpperCase()] ?? word).join(" ");

/** The letters a company trades under, from what a file calls it. Marked with its exchange when the name only fits one. */
async function lettersOf(company: string, currency?: Currency): Promise<string | null> {
  const name = company.split(/ {2,}| - |\bWE ACTED\b|\bAS (AGENT|PRINCIPAL)\b|\bUNSOLICITED\b/i)[0].replace(SHARE_WORDS, " ").replace(/[^\p{L}\p{N}& ]/gu, " ").replace(/\s+/g, " ").trim();
  const full = inFull(name);
  const words = full.split(" ");
  const first = words[0]?.toLowerCase();
  if (!first) return null;
  for (const query of new Set([full, words.slice(0, 3).join(" "), words.slice(0, 2).join(" ")])) {
    const named = ((await searchListings(query)) ?? []).filter((listing) => listing.name.toLowerCase().includes(first));
    // Funds that hold a single company carry its name too
    const companies = /\b(ETF|FUND|INDEX|PORTFOLIO)\b/i.test(company) ? [] : named.filter((listing) => listing.sector !== "ETF");
    const alike = companies.length > 0 ? companies : named;
    const [american, canadian] = (["USD", "CAD"] as const).map((money) => alike.find((listing) => listing.currency === money));
    const best = currency === "USD" ? american : currency === "CAD" ? (canadian ?? american) : (canadian ?? american);
    if (!best) continue;
    const letters = formatYahooSymbol(best.symbol, best.sector, best.currency);
    // Listed in both under the same letters: the price paid says which
    const base = letters.replace(/\.TO$/, "");
    return !currency && american && canadian && formatYahooSymbol(american.symbol, american.sector, american.currency) === base ? base : letters;
  }
  return null;
}

const FAR_OFF = 0.2;
const RETRY_MS = 1200;

/**
 * Works out which stock each row means, and what it cost in both currencies. `owned` is what's here already, so shares of the same company bought on another
 * exchange join them.
 */
export async function buildTrades(rows: ImportRow[], now = new Date(), owned: string[] = []): Promise<Imported> {
  const skipped = new Set<string>();
  const unpriced = new Set<string>();
  const today = now.toISOString().slice(0, 10);
  // Before today's close, "at the close" would still be in the future
  const closeTime = (date: string) => [`${date}T20:00:00.000Z`, date === today ? now.toISOString() : "9"].sort()[0];
  const oldest = `${now.getFullYear() - OLDEST_YEARS}${today.slice(4)}`;
  const rates = await fetchDailyCloses("USDCAD=X", "10y");
  if (rates.length === 0) throw new Error("Past prices couldn’t be loaded. Try again in a moment.");
  const rateOn = lookup(rates);

  const groups = new Map<string, ImportRow[]>();
  // A line without a currency is most likely the same listing as the others with its letters
  const names = [...new Map(rows.filter((row) => row.company).map((row) => [`${row.company}|${row.currency ?? ""}`, row]))];
  const letters = new Map(await Promise.all(names.map(async ([key, row]) => [key, await lettersOf(row.company!, row.currency)] as const)));
  const lettered = rows.flatMap((row): ImportRow[] => {
    if (!row.company) return [row];
    const symbol = letters.get(`${row.company}|${row.currency ?? ""}`);
    if (symbol) return [{ ...row, symbol }];
    skipped.add(`“${row.company}” (no US or Canadian stock found by that name)`);
    return [];
  });
  const settled = lettered.map((row): ImportRow => {
    if (row.currency) return row;
    const others = new Set(lettered.flatMap((other) => (other.symbol === row.symbol && other.currency ? [other.currency] : [])));
    return others.size === 1 && (row.isTransfer || row.isGrant) ? { ...row, currency: [...others][0] } : row;
  });
  const named = settled.map(nowCalled);
  const ids = new Map(named.map((row, i) => [row, i]));
  for (const row of named) {
    const key = `${row.symbol}|${row.currency ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const histories = new Map<string, History>();
  const nativeOf = (symbol: string) => getStockExpectedCurrency(symbol);
  /** How far a row's price is from what the stock closed at that day, as a fraction. */
  const errorOf = (row: ImportRow, { symbol, priced }: Candidate) => {
    const close = closeOn(histories.get(symbol)!, row.date);
    if (!close || row.price === undefined) return null;
    const native = nativeOf(symbol);
    const expected = native === priced ? close.price : native === "USD" ? close.price * rateOn(row.date) : close.price / rateOn(row.date);
    return Math.abs(row.price / expected - 1);
  };

  const trades: ImportedTrade[] = [];
  /** Shares bought and all sold again need no prices but the file's own. Returns false when that's not what these are. */
  const keepGone = (group: ImportRow[]) => {
    const inTime = [...group].sort((a, b) => a.date.localeCompare(b.date) || (a.trade_type === "BUY" ? -1 : 1));
    let owned = 0;
    const isWhole = inTime.every((row) => row.price && !row.isTransfer && !row.isGrant && row.date >= oldest && row.date <= today && (owned += row.trade_type === "BUY" ? row.quantity : -row.quantity) >= -1e-3);
    if (!isWhole || Math.abs(owned) > 1e-3) return false;
    for (const row of inTime) {
      const [paid, currency] = [row.price!, row.currency ?? "USD"];
      trades.push({
        id: `import-${ids.get(row)}`,
        created_at: closeTime(row.date),
        symbol: row.symbol + GONE,
        trade_type: row.trade_type,
        quantity: row.quantity,
        ...inBoth(paid + ((row.trade_type === "BUY" ? 1 : -1) * (row.fee ?? 0)) / row.quantity, currency, rateOn(row.date)),
        paid,
        currency,
        warning: "Not listed any more, so only your own prices count",
      });
    }
    return true;
  };
  await Promise.all(
    [...groups.values()].map(async (group) => {
      const all = candidatesFor(group[0]);
      const findListed = async (candidates: Candidate[]) => {
        const load = (list: Candidate[]) => Promise.all(list.map(async ({ symbol }) => histories.set(symbol, await fetchDailyHistory(formatYahooSymbol(symbol), "10y"))));
        await load(candidates);
        const unanswered = candidates.filter(({ symbol }) => histories.get(symbol)!.isUnanswered);
        if (unanswered.length > 0) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
          await load(unanswered);
        }
        return candidates.filter(({ symbol }) => histories.get(symbol)!.closes.length > 0);
      };
      let listed = await findListed(all);
      // Only then the smaller Canadian exchanges, which few files need
      if (listed.length === 0 && group[0].currency !== "USD" && !group[0].symbol.includes(".")) listed = await findListed([".V", ".NE", ".CN"].map((exchange) => ({ symbol: group[0].symbol + exchange, priced: group[0].currency ?? "CAD" })));
      if (histories.get(all[0].symbol)!.isUnanswered || (listed.length === 0 && all.some(({ symbol }) => histories.get(symbol)!.isUnanswered))) {
        skipped.add(`${group[0].symbol} (Yahoo Finance didn’t answer. Go back and read the file again in a minute.)`);
        return;
      }
      if (listed.length === 0) {
        if (keepGone(group)) return;
        unpriced.add(group[0].symbol);
        skipped.add(`${group[0].symbol} (no prices: taken over, delisted, or not a US or Canadian stock)`);
        return;
      }
      // The same letters can be AT&T in New York and Telus in Toronto. The price paid says which one it was.
      const scored = listed.map((candidate) => {
        const errors = group.map((row) => errorOf(row, candidate)).filter((error) => error !== null).sort((a, b) => a - b);
        return { candidate, error: errors[Math.floor(errors.length / 2)] ?? null };
      });
      const closest = scored.reduce((found, next) => ((next.error ?? Infinity) < (found.error ?? Infinity) - 0.02 ? next : found));
      const [expected] = scored;
      // US dollars settle it. Canadian ones usually do, unless only the US listing's price fits.
      const isSettled = group[0].currency === "USD" || (group[0].currency === "CAD" && (expected.error ?? 0) <= FAR_OFF);
      const best = isSettled || (closest.error ?? Infinity) > FAR_OFF ? expected : closest;
      const { symbol, priced } = best.candidate;
      const isGuess = best.error === null && listed.length > 1 && !group[0].currency;

      const allSplits = group.some((row) => row.date < oldest) ? await fetchAllSplits(formatYahooSymbol(symbol)) : [];
      // Another company can have taken over the letters of one that failed
      const beforeListed = group.filter((row) => row.date <= today && row.date >= oldest && !closeOn(histories.get(symbol)!, row.date));
      const gone = new Set(beforeListed.length > 0 && keepGone(beforeListed) ? beforeListed : []);
      for (const row of group) {
        if (gone.has(row)) continue;
        const isOld = row.date < oldest;
        const close = closeOn(histories.get(symbol)!, isOld ? oldest : row.date);
        if (row.date > today || !close) {
          if (row.date <= today) unpriced.add(row.symbol);
          skipped.add(`${row.symbol} on ${row.date} (${row.date > today ? "in the future" : "no price that day"})`);
          continue;
        }
        if (isOld && !allSplits) {
          skipped.add(`${row.symbol} on ${row.date} (its old splits couldn’t be loaded)`);
          continue;
        }
        const grew = isOld ? allSplits!.filter((split) => split.date > row.date && split.date <= close.date).reduce((product, split) => product * split.ratio, 1) : 1;
        const native = nativeOf(symbol);
        const [paid, currency] = row.price === undefined || isOld ? [close.price, native] : [row.price, priced];
        const error = isOld ? null : errorOf(row, best.candidate);
        const warning = isOld
          ? `Traded on ${row.date}. TrackMarket looks back ${OLDEST_YEARS} years, so it counts from the price on ${close.date}`
          : row.isTransfer && row.trade_type === "SELL"
            ? undefined
          : row.isTransfer
            ? `Moved in from another broker, so it counts from that day${isGuess ? ". Could also be the Canadian listing: add a Currency column to choose" : ""}`
          : row.isGrant
            ? "Given to you, not bought, so it counts from that day’s price"
            : error !== null && error > FAR_OFF
            ? `It closed at ${close.price.toFixed(2)} ${native} that day`
            : isGuess
              ? "Could also be the Canadian listing. Add a Currency column to choose."
              : undefined;
        trades.push({
          id: `import-${ids.get(row)}`,
          created_at: closeTime(close.date),
          symbol,
          trade_type: row.trade_type,
          quantity: row.quantity * grew,
          ...inBoth(paid + ((row.trade_type === "BUY" ? 1 : -1) * (isOld ? 0 : (row.fee ?? 0))) / row.quantity, currency, rateOn(close.date)),
          ...(row.isTransfer && { isTransfer: true }),
          ...(row.isHindsight && { isHindsight: true }),
          paid,
          currency,
          warning,
          isFarOff: !row.isTransfer && error !== null && error > FAR_OFF,
        });
      }
    }),
  );

  // The same shares can be bought in Toronto and sold in New York. A receipt or a namesake isn't the same share.
  const here = owned.filter((symbol) => !symbol.endsWith(GONE));
  await Promise.all(here.filter((symbol) => !histories.has(symbol)).map(async (symbol) => histories.set(symbol, await fetchDailyHistory(formatYahooSymbol(symbol), "10y"))));
  for (const trade of trades) {
    const name = histories.get(trade.symbol)?.name;
    if (!name || here.includes(trade.symbol)) continue;
    const currency = getStockExpectedCurrency(trade.symbol);
    const isTwin = (symbol: string) => histories.get(symbol)?.name === name && getStockExpectedCurrency(symbol) !== currency;
    const twin = here.find(isTwin) ?? (currency === "USD" ? trades.find((other) => isTwin(other.symbol))?.symbol : undefined);
    if (twin) trade.symbol = twin;
  }
  const splits = Object.fromEntries([...histories].map(([symbol, { splits: found }]) => [symbol, found]));
  if (trades.length === 0) throw new Error("None of those trades could be matched to a US or Canadian stock.");
  return { trades, skipped: [...skipped], unpriced: [...unpriced], splits };
}

const TRANSFER_DAYS = 30;
const daysApart = (a: Trade, b: Trade) => Math.abs(Date.parse(a.created_at) - Date.parse(b.created_at)) / 86_400_000;
const isSame = (a: number, b: number) => Math.abs(a - b) < 1e-3;
const count = (quantity: number) => Number(quantity.toFixed(3));
/** The day, the shares and the price paid, in whichever currency it was paid in */
const isSameTrade = (a: Trade, b: Trade) =>
  a.symbol === b.symbol && a.trade_type === b.trade_type && a.quantity === b.quantity && a.created_at.slice(0, 10) === b.created_at.slice(0, 10) && (a.price === b.price || a.usd === b.usd);

export type Combined = { trades: Trade[]; added: number; notes: string[]; leftOut: string[]; /** The stocks in `leftOut` */ unmatched: string[]; repeats: number };

/**
 * One portfolio from the trades already here and the ones in a file. Shares moved between two brokers are still the same
 * shares, and a sale at one can be of shares bought at the other.
 */
export function combine(here: Trade[], found: Trade[], splits: Imported["splits"], countsRepeats = false): Combined {
  const notes: string[] = [];
  const leftOut: string[] = [];
  const unmatched = new Set<string>();
  // A newer file from the same broker has the old trades in it too. Two alike in one file are still two.
  const unpaired = [...here];
  const isRepeat = (trade: Trade) => {
    const at = unpaired.findIndex((other) => isSameTrade(trade, other));
    return at >= 0 && unpaired.splice(at, 1).length > 0;
  };
  const fresh = found.filter((trade) => !isRepeat(trade));
  const repeats = found.length - fresh.length;

  /** In today's shares, less what was sold */
  const sharesOf = (trade: Trade) => signedShares(adjustForSplits([trade], splits)[0]);
  const isOut = (trade: Trade) => trade.isTransfer === true && trade.trade_type === "SELL";
  const news = countsRepeats ? found : fresh;
  let trades = [...here, ...news.filter((trade) => !isOut(trade))];
  const ownedAt = (list: Trade[], symbol: string, when: string) =>
    list.filter((trade) => trade.symbol === symbol && trade.created_at <= when).reduce((sum, trade) => sum + sharesOf(trade), 0);

  for (const out of news.filter(isOut)) {
    const moved = -sharesOf(out);
    const arrival = trades.find((trade) => trade.isTransfer && trade.symbol === out.symbol && isSame(sharesOf(trade), moved) && daysApart(trade, out) <= TRANSFER_DAYS);
    const others = trades.filter((trade) => trade !== arrival);
    const wasBought = ownedAt(others, out.symbol, out.created_at) >= moved - 1e-3;
    if (arrival && wasBought) {
      trades = others;
      notes.push(`${count(moved)} ${out.symbol} moved between your brokers, so they count from when you bought them.`);
    } else if (wasBought) notes.push(`${count(moved)} ${out.symbol} moved to another broker still count as yours.`);
  }
  // The other broker's file may not have said they left
  const taken = new Map<string, number>();
  trades = trades.flatMap((trade) => {
    if (!trade.isTransfer || here.includes(trade)) return [trade];
    const shares = sharesOf(trade);
    const known = Math.min(shares, Math.max(0, ownedAt(here, trade.symbol, trade.created_at) - (taken.get(trade.symbol) ?? 0)));
    if (known < 1e-3) return [trade];
    taken.set(trade.symbol, (taken.get(trade.symbol) ?? 0) + known);
    notes.push(`${count(known)} ${trade.symbol} moved in were already here, so they aren’t counted twice.`);
    return isSame(known, shares) ? [] : [{ ...trade, quantity: (trade.quantity * (shares - known)) / shares }];
  });

  // A file that starts partway through can sell shares it never shows being bought
  const held = new Map<string, number>();
  const kept = inOrder(trades).flatMap((trade) => {
    const owned = held.get(trade.symbol) ?? 0;
    const after = owned + sharesOf(trade);
    // Brokers round part shares, so selling them all can come out a sliver over
    if (after >= -1e-3) {
      held.set(trade.symbol, after);
      return [trade];
    }
    unmatched.add(trade.symbol);
    leftOut.push(`${count(-after)} ${trade.symbol} (sold more than ${here.length > 0 ? "you’re shown" : "the file shows"} being bought)`);
    if (owned < 1e-3) return [];
    // The shares it does show were certainly sold
    held.set(trade.symbol, 0);
    return [{ ...trade, quantity: (trade.quantity * owned) / -sharesOf(trade) }];
  });
  return { trades: kept, added: kept.filter((trade) => !here.includes(trade)).length, notes, leftOut, unmatched: [...unmatched], repeats };
}
