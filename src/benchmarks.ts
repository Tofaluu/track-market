// Which funds stand in for "the market" and "the sector" when a stock's move is split.
import type { Stock } from "./stocks";
import { formatYahooSymbol } from "./services/yahooFinance";

/** `name` is how it reads in a sentence. */
export type Benchmark = { symbol: string; name: string };
export type Benchmarks = { market: Benchmark; sector?: Benchmark };

const US_MARKET: Benchmark = { symbol: "SPY", name: "The US market" };
const CANADIAN_MARKET: Benchmark = { symbol: "XIC.TO", name: "The Canadian market" };

const CHIPS: Benchmark = { symbol: "SMH", name: "Chip stocks" };
const SOFTWARE: Benchmark = { symbol: "IGV", name: "Software stocks" };
const TECH: Benchmark = { symbol: "XLK", name: "Tech stocks" };
const MEDIA: Benchmark = { symbol: "XLC", name: "Media and internet stocks" };
const CONSUMER: Benchmark = { symbol: "XLY", name: "Consumer stocks" };
const STAPLES: Benchmark = { symbol: "XLP", name: "Everyday-goods stocks" };
const FINANCE: Benchmark = { symbol: "XLF", name: "Financial stocks" };
const BITCOIN: Benchmark = { symbol: "IBIT", name: "Bitcoin" };
const HEALTH: Benchmark = { symbol: "XLV", name: "Healthcare stocks" };
const ENERGY: Benchmark = { symbol: "XLE", name: "Energy stocks" };
const INDUSTRY: Benchmark = { symbol: "XLI", name: "Industrial stocks" };
const MATERIALS: Benchmark = { symbol: "XLB", name: "Materials stocks" };
const PROPERTY: Benchmark = { symbol: "XLRE", name: "Property stocks" };
const UTILITIES: Benchmark = { symbol: "XLU", name: "Utility stocks" };

// First match wins, so the narrower words come first. The text is the directory's wording or Yahoo's.
const US_SECTORS: [RegExp, Benchmark][] = [
  [/bitcoin|crypto/i, BITCOIN],
  [/semiconductor|chip|silicon|foundry|lithography/i, CHIPS],
  [/streaming|media|internet|search|entertainment|gaming & metaverse|telecom|communication/i, MEDIA],
  [/pharma|health|medic|biotech|oncology/i, HEALTH],
  [/bank|financ|payment|brokerage|asset management|lending|insurance|fintech/i, FINANCE],
  [/consumer defensive/i, STAPLES],
  [/real estate|\breit\b/i, PROPERTY],
  [/gold|mining|materials|chemicals|steel/i, MATERIALS],
  [/consumer cyclical|vehicle|automotive|trucks|retail|apparel|restaurant|fast food|e-commerce|travel|hospitality|leisure|luxury/i, CONSUMER],
  [/beverage|staples|snack|grocery|household|tobacco/i, STAPLES],
  [/utilities/i, UTILITIES],
  [/oil|gas|\benergy\b/i, ENERGY],
  [/aerospace|defense|industrial|machinery|rail|freight|jet engines|airline|transport/i, INDUSTRY],
  [/software|cloud|cyber|data|enterprise|workflow|\bAI\b/i, SOFTWARE],
  [/electronics|network|hardware|tech/i, TECH],
];

const CANADIAN_SECTORS: [RegExp, Benchmark][] = [
  [/bank|financ|wealth|insurance|asset management/i, { symbol: "XFN.TO", name: "Canadian financial stocks" }],
  [/software|technology|e-commerce infrastructure/i, { symbol: "XIT.TO", name: "Canadian tech stocks" }],
  [/oil|gas|energy|pipeline/i, { symbol: "XEG.TO", name: "Canadian energy stocks" }],
  [/real estate|\breit\b/i, { symbol: "XRE.TO", name: "Canadian property stocks" }],
  [/utilities/i, { symbol: "XUT.TO", name: "Canadian utility stocks" }],
  [/gold|mining/i, { symbol: "XGD.TO", name: "Gold miners" }],
];

// Where the directory's wording would point at the wrong fund
const EXCEPTIONS: Record<string, Benchmark> = { WMT: STAPLES, COST: STAPLES, UBER: INDUSTRY, AMZN: CONSUMER, META: MEDIA };

/** Funds that hold most of a market, so all of their movement is the market's. */
export const isBroadFund = (stock: Pick<Stock, "name" | "sector">) =>
  isFund(stock) && /all-equity|all-in-one|broad|S&P|total|core|nasdaq 100|dow|small-cap|world|global market|balanced|growth etf/i.test(`${stock.name} ${stock.sector}`);

export const isFund = (stock: Pick<Stock, "name" | "sector">) => /\b(ETF|index|fund|SPDR)\b/i.test(`${stock.name} ${stock.sector}`);

/** Nothing for funds: they hold many companies, so there is no single company's part to find. */
export function benchmarksFor(stock: Pick<Stock, "symbol" | "name" | "sector" | "currency">): Benchmarks | null {
  if (isFund(stock)) return null;
  const isCanadian = formatYahooSymbol(stock.symbol, stock.sector, stock.currency).endsWith(".TO");
  const sector = isCanadian
    ? CANADIAN_SECTORS.find(([words]) => words.test(stock.sector))?.[1]
    : (EXCEPTIONS[stock.symbol] ?? US_SECTORS.find(([words]) => words.test(stock.sector))?.[1]);
  return { market: isCanadian ? CANADIAN_MARKET : US_MARKET, sector };
}
