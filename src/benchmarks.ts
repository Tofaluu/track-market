// Which funds stand in for "the market" and "the sector" when a stock's move is split.
import type { Stock } from "./stocks";
import { formatYahooSymbol } from "./services/yahooFinance";

/** `name` is how it reads in a sentence. `before` stands in on the days before the fund existed, and `since` is its first day, when that matters. */
export type Benchmark = { symbol: string; name: string; before?: string; since?: string };
export type Benchmarks = { market: Benchmark; sector?: Benchmark; isForFund?: boolean };

const US_MARKET: Benchmark = { symbol: "SPY", name: "The US market" };
const CANADIAN_MARKET: Benchmark = { symbol: "XIC.TO", name: "The Canadian market" };

const CHIPS: Benchmark = { symbol: "SMH", name: "Chip stocks" };
const SOFTWARE: Benchmark = { symbol: "IGV", name: "Software stocks" };
const TECH: Benchmark = { symbol: "XLK", name: "Tech stocks" };
const MEDIA: Benchmark = { symbol: "XLC", name: "Media and internet stocks" };
const CONSUMER: Benchmark = { symbol: "XLY", name: "Consumer stocks" };
const STAPLES: Benchmark = { symbol: "XLP", name: "Everyday-goods stocks" };
const FINANCE: Benchmark = { symbol: "XLF", name: "Financial stocks" };
const BITCOIN: Benchmark = { symbol: "IBIT", name: "Bitcoin", before: "BTC-USD" };
const HEALTH: Benchmark = { symbol: "XLV", name: "Healthcare stocks" };
const ENERGY: Benchmark = { symbol: "XLE", name: "Energy stocks" };
const INDUSTRY: Benchmark = { symbol: "XLI", name: "Industrial stocks" };
const MATERIALS: Benchmark = { symbol: "XLB", name: "Materials stocks" };
const PROPERTY: Benchmark = { symbol: "XLRE", name: "Property stocks" };
const UTILITIES: Benchmark = { symbol: "XLU", name: "Utility stocks" };

// The sectors Yahoo sorts every company into
const US_SECTORS: Record<string, Benchmark> = {
  Technology: TECH,
  "Financial Services": FINANCE,
  Healthcare: HEALTH,
  "Consumer Cyclical": CONSUMER,
  "Consumer Defensive": STAPLES,
  "Communication Services": MEDIA,
  Industrials: INDUSTRY,
  Energy: ENERGY,
  Utilities: UTILITIES,
  "Basic Materials": MATERIALS,
  "Real Estate": PROPERTY,
};
const CANADIAN_TECH: Benchmark = { symbol: "XIT.TO", name: "Canadian tech stocks" };
const CANADIAN_FINANCE: Benchmark = { symbol: "XFN.TO", name: "Canadian financial stocks" };
const CANADIAN_ENERGY: Benchmark = { symbol: "XEG.TO", name: "Canadian energy stocks" };
const CANADIAN_INDUSTRY: Benchmark = { symbol: "ZIN.TO", name: "Canadian industrial stocks" };
const CANADIAN_STAPLES: Benchmark = { symbol: "XST.TO", name: "Canadian everyday-goods stocks" };
const CANADIAN_SECTORS: Record<string, Benchmark> = {
  Technology: CANADIAN_TECH,
  "Financial Services": CANADIAN_FINANCE,
  Energy: CANADIAN_ENERGY,
  Industrials: CANADIAN_INDUSTRY,
  "Consumer Defensive": CANADIAN_STAPLES,
  // Canada has too few of these for a fund of its own, so theirs are worldwide
  Healthcare: { symbol: "XHC.TO", name: "Global healthcare stocks" },
  "Consumer Cyclical": { symbol: "XCD.TO", name: "Global consumer stocks" },
  "Real Estate": { symbol: "XRE.TO", name: "Canadian property stocks" },
  Utilities: { symbol: "XUT.TO", name: "Canadian utility stocks" },
  "Basic Materials": { symbol: "XMA.TO", name: "Canadian materials stocks" },
};

/** Industries that move together more than the sector they're filed under. */
const industryFund = (industry: string, isCanadian: boolean): Benchmark | undefined =>
  /^Semiconductor/.test(industry) ? CHIPS : /^Software/.test(industry) && !isCanadian ? SOFTWARE : industry === "Gold" && isCanadian ? { symbol: "XGD.TO", name: "Gold miners" } : undefined;

// The built-in directory describes companies in its own words, so each one's fund is picked by hand
const BY_HAND = new Map<string, Benchmark>(
  (
    [
      [CHIPS, "NVDA TSM AVGO AMD QCOM ASML INTC"],
      [SOFTWARE, "MSFT PLTR CRM ORCL IBM ADBE NOW SNOW PANW CRWD"],
      [TECH, "AAPL CSCO"],
      [MEDIA, "GOOGL META NFLX SPOT DIS RBLX"],
      [CONSUMER, "AMZN TSLA ABNB HD NKE SBUX MCD LULU GME RIVN"],
      [STAPLES, "WMT COST KO PEP PG"],
      [FINANCE, "JPM BAC V MA GS MS BLK PYPL HOOD BAM SOFI"],
      [BITCOIN, "MSTR COIN"],
      [HEALTH, "LLY JNJ UNH ABBV PFE"],
      [ENERGY, "XOM CVX"],
      [INDUSTRY, "UBER BA CAT GE LMT"],
      [CANADIAN_TECH, "SHOP CSU"],
      [CANADIAN_FINANCE, "RY TD BNS BMO"],
      [CANADIAN_ENERGY, "ENB"],
      [CANADIAN_INDUSTRY, "CNR CP"],
      [CANADIAN_STAPLES, "ATD"],
    ] as const
  ).flatMap(([fund, symbols]) => symbols.split(" ").map((symbol) => [symbol, fund] as const)),
);

/**
 * Foreign companies listed in New York that follow their home market, or their own industry worldwide, far more than the
 * matching US sector. The rest keep the US one: drug and oil companies move with it wherever they're from.
 */
const ABROAD = new Map<string, Benchmark>(
  (
    [
      [{ symbol: "KWEB", name: "Chinese internet stocks" }, "BABA PDD JD BIDU NTES TCOM BILI TME BEKE FUTU VIPS EDU TCEHY"],
      [{ symbol: "FXI", name: "Chinese stocks" }, "NIO LI XPEV YUMC"],
      [{ symbol: "EWZ", name: "Brazilian stocks" }, "VALE PBR ITUB BBD NU ABEV GGB"],
      [{ symbol: "INDA", name: "Indian stocks" }, "HDB IBN"],
      [{ symbol: "EWJ", name: "Japanese stocks" }, "MUFG SMFG MFG NMR"],
      [{ symbol: "EUFN", name: "European financial stocks" }, "HSBC BCS UBS SAN ING"],
      [{ symbol: "PICK", name: "Mining stocks worldwide" }, "BHP RIO"],
    ] as const
  ).flatMap(([fund, symbols]) => symbols.split(" ").map((symbol) => [symbol, fund] as const)),
);

export const isFund = (stock: Pick<Stock, "name" | "sector">) => stock.sector === "ETF" || /\b(ETF|Index)\b/.test(stock.sector);

// Funds holding most of a stock market, so all of their movement is the market's. Any other fund keeps a part of its own,
// including ones that lean one way, like the Nasdaq 100 or small companies.
const BROAD_FUNDS = new Set(
  (
    "SPY VOO IVV SPLG SPYM VTI ITOT SCHB SCHX VV IWB IWV DFAC DFUS VT ACWI " +
    // The same as mutual funds
    "VTSAX VTSMX VITSX VFIAX VFINX VINIX VIIIX VTWAX FXAIX FSKAX FZROX FNILX SWPPX SWTSX " +
    "XEQT VEQT ZEQT TEQT HEQT XIC XIU VCN ZCN HXT VFV ZSP XUS XSP VSP VUN XUU HXS XAW VXC"
  ).split(" "),
);
/** The letters alone, whichever exchange or currency it's listed in */
const bare = (symbol: string) => symbol.replace(/(-U)?\.(TO|US)$/, "");
export const isBroadFund = (stock: Pick<Stock, "symbol" | "name" | "sector">) => isFund(stock) && BROAD_FUNDS.has(bare(stock.symbol));

/** Holds nothing but US dollars, and is mostly used to change money cheaply. */
export const isDollarFund = (symbol: string) => symbol === "DLR.TO";

/** Canadian funds of US stocks that don't hedge, so the US dollar moves them as much as it moves the stocks. */
const US_IN_CANADA = new Set("VFV ZSP XUS VUN XUU HXS".split(" "));
export const holdsDollars = (stock: Pick<Stock, "symbol" | "name" | "sector">) => isFund(stock) && US_IN_CANADA.has(bare(stock.symbol));

/** Receipts for US shares trade in Toronto, with the exchange rate hedged away, so they move as the US share does. */
const isReceipt = (name: string) => name.endsWith("(CDR)");
const tradesInCanada = (stock: Pick<Stock, "symbol" | "name" | "sector" | "currency">) =>
  /\.(TO|V|NE|CN)$/.test(formatYahooSymbol(stock.symbol, stock.sector, stock.currency)) && !isReceipt(stock.name) && !stock.symbol.endsWith("-U.TO");

/** Nothing for funds: they hold many companies, so there is no single company's part to find. */
export function benchmarksFor(stock: Pick<Stock, "symbol" | "name" | "sector" | "currency">): Benchmarks | null {
  if (isFund(stock)) return null;
  const isCanadian = tradesInCanada(stock);
  // Yahoo's wording is "Industry · Sector"
  const [industry, sector] = stock.sector.split(" · ");
  const abroad = isCanadian ? undefined : ABROAD.get(stock.symbol.replace(/\.(TO|NE|US)$/, ""));
  const fund = abroad ?? (sector ? (industryFund(industry, isCanadian) ?? (isCanadian ? CANADIAN_SECTORS : US_SECTORS)[sector]) : BY_HAND.get(stock.symbol));
  return { market: isCanadian ? CANADIAN_MARKET : US_MARKET, sector: fund };
}

/** A fund that isn't the market itself can still be told apart from it. */
export const fundBenchmarks = (stock: Pick<Stock, "symbol" | "name" | "sector" | "currency">): Benchmarks | null =>
  isBroadFund(stock) || isDollarFund(stock.symbol) ? null : { market: tradesInCanada(stock) ? CANADIAN_MARKET : US_MARKET, isForFund: true };
