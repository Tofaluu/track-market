// What the app knows about a stock, and which currency it trades in.
export type Currency = "USD" | "CAD";

export type Stock = {
  symbol: string;
  name: string;
  sector: string;
  currency?: string;
  price: number;
  change: number;
  percentChange: number;
  /** false until the first real quote arrives. Its numbers are zeros and must not be shown or counted. */
  synced?: boolean;
};

// Written without ".TO" in the app, though Yahoo needs it
const TORONTO_SYMBOLS = new Set([
  "XEQT", "VEQT", "VFV", "XIC", "ZEB", "VDY", "XIU", "ZSP", "XAW", "VIU", "VEE",
  "SHOP", "RY", "TD", "BNS", "BMO", "CM", "ENB", "TRP", "CNQ", "SU", "CP", "CNR",
  "CSU", "ATD", "BCE", "T", "MFC", "SLF", "POW", "WCN", "GFL", "NTR", "ABX", "AEM",
]);

/** A company that was taken over or failed, and only has the prices its owner traded at */
export const isGone = (symbol: string) => symbol.endsWith(GONE);
export const GONE = ".OLD";

export function getStockExpectedCurrency(symbol: string, sector?: string, explicitCurrency?: string): Currency {
  if (explicitCurrency === "CAD" || explicitCurrency === "USD") return explicitCurrency;
  const clean = symbol.trim().toUpperCase();
  // Toronto lists some funds in US dollars too, as in ZSP-U.TO
  if (/(\.US|-U\.TO)$/.test(clean)) return "USD";
  if (/\.(TO|V|NE|CN)$/.test(clean) || TORONTO_SYMBOLS.has(clean)) return "CAD";
  return sector && /Canadian|TSX/.test(sector) ? "CAD" : "USD";
}
