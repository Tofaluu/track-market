// Shared numeric formatting helpers for prices, market caps, and signed deltas.
export function formatPrice(value: number): string {
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    // Below a dollar a cent is a big part of the price
    maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2,
  })}`;
}

/** An amount of money, always to the cent. */
export const formatMoney = (value: number) => `${value <= -0.005 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function formatMarketCapFromNumber(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")} B`;
}

export function formatMarketCapFromString(value: string): string {
  const numeric = Number.parseFloat(value.replace(/[^0-9.]/g, ""));
  return formatMarketCapFromNumber(numeric);
}

export function parseMarketCap(value: string): number {
  // Market cap strings are stored with currency/suffix text in the data source.
  return Number.parseFloat(value.replace(/[^0-9.]/g, ""));
}

export function formatSignedChange(value: number): string {
  const sign = value >= 0 ? "+" : "-";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPercentChange(value: number): string {
  const sign = value >= 0 ? "+" : "-";
  return `${sign}${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

export function formatVolume(value: number): string {
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(2)}B`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return value.toLocaleString("en-US");
}

export function changeArrow(value: number): string {
  return value >= 0 ? "↑" : "↓";
}

/** The name as it reads in a sentence: "Royal Bank of Canada (TSX/NYSE)" becomes "Royal Bank of Canada". */
export function companyName(name: string): string {
  // A fund that only holds one thing moves for that thing's reasons
  if (/\b(trust|shares|etf|fund)\b/i.test(name) && !/miner|index|global|strategy|income|yield|premium|covered|short|inverse|ultra|bull|bear|\dx| and |&/i.test(name)) {
    const only = /\b(bitcoin|ethereum|gold|silver)\b/i.exec(name)?.[1].toLowerCase();
    if (only) return only[0].toUpperCase() + only.slice(1);
  }
  return name
    .replace(/\s*\(.*?\)/g, "")
    .replace(/ (Index )?(Fund )?(ETF )?Shares$/i, "")
    .replace(/,? (Inc|Incorporated|Corporation|Corp|Holdings?|Company|Ltd|N\.V|PLC)\.?$/i, "")
    .trim();
}

/** Nvidia’s, but Devices’ */
export const possessive = (name: string) => `${name}${/s$/i.test(name) ? "’" : "’s"}`;
