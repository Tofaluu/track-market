// Plays the same portfolio again and again with the companies picked blindly: the same money, on the same days, in the
// same sectors. Where the real result falls among them says more about luck than any percentage can.
import { withDividends, type DailyClose } from "./attribution";
import { ratesBetween } from "./currency";
import type { Trade } from "./ledger";
import type { HoldingMoves } from "./portfolio";
import { lookup, lotsOf } from "./portfolioMove";
import { fetchDailyHistory, formatYahooSymbol } from "./services/yahooFinance";
import type { Currency } from "./stocks";

export const PICKERS = 1000;

/** Well-known companies in each sector fund, as Yahoo writes them. */
const PEERS: Record<string, string> = {
  SMH: "NVDA AVGO AMD QCOM INTC TXN MU AMAT LRCX KLAC ADI MRVL MCHP ON TSM ASML",
  IGV: "MSFT ORCL CRM ADBE NOW INTU PANW CRWD SNPS CDNS ADSK WDAY FTNT DDOG TEAM ZM",
  XLK: "AAPL CSCO IBM ACN HPQ DELL ANET APH TEL GLW NTAP KEYS CTSH EPAM",
  XLC: "GOOGL META NFLX DIS TMUS VZ T CMCSA TTWO SPOT PINS SNAP",
  XLY: "AMZN TSLA HD MCD LOW NKE SBUX TJX BKNG CMG F GM LULU ETSY",
  XLP: "PG KO PEP WMT COST PM MO CL MDLZ KMB GIS KR TGT EL",
  XLF: "JPM BAC WFC GS MS C BLK SCHW AXP V MA PYPL PGR CB",
  XLV: "LLY JNJ UNH ABBV PFE MRK TMO ABT DHR AMGN BMY GILD CVS MDT",
  XLE: "XOM CVX COP EOG SLB PSX MPC VLO OXY WMB KMI HAL DVN BKR",
  XLI: "CAT GE BA LMT HON UNP UPS RTX DE ETN MMM FDX EMR CSX",
  XLB: "LIN SHW APD ECL FCX NEM NUE DOW DD PPG VMC MLM",
  XLRE: "PLD AMT EQIX WELL SPG PSA O CCI DLR VICI",
  XLU: "NEE SO DUK AEP SRE D EXC XEL PEG ED WEC ES",
  IBIT: "COIN MSTR MARA RIOT CLSK HUT HIVE",
  KWEB: "BABA PDD JD BIDU NTES TCOM BILI TME BEKE FUTU VIPS",
  FXI: "NIO LI XPEV YUMC BABA PDD JD BIDU NTES TCOM ZTO HTHT",
  EWZ: "VALE PBR ITUB BBD NU ABEV GGB",
  INDA: "HDB IBN INFY WIT RDY",
  EWJ: "MUFG SMFG MFG NMR TM SONY HMC TAK",
  EUFN: "HSBC BCS UBS SAN ING DB LYG NWG BBVA",
  PICK: "BHP RIO VALE FCX SCCO TECK NUE",
  "XIT.TO": "SHOP.TO CSU.TO GIB-A.TO OTEX.TO KXS.TO DSG.TO CLS.TO LSPD.TO",
  "XFN.TO": "RY.TO TD.TO BNS.TO BMO.TO CM.TO NA.TO MFC.TO SLF.TO GWO.TO IFC.TO",
  "XEG.TO": "ENB.TO CNQ.TO SU.TO CVE.TO IMO.TO TOU.TO TRP.TO PPL.TO WCP.TO",
  "ZIN.TO": "CNR.TO CP.TO WCN.TO TRI.TO CAE.TO AC.TO TFII.TO WSP.TO STN.TO FTT.TO",
  "XST.TO": "ATD.TO L.TO MRU.TO WN.TO EMP-A.TO SAP.TO PBH.TO MFI.TO",
  "XRE.TO": "REI-UN.TO CAR-UN.TO GRT-UN.TO HR-UN.TO SRU-UN.TO FCR-UN.TO CSH-UN.TO AP-UN.TO",
  "XUT.TO": "FTS.TO EMA.TO H.TO CU.TO AQN.TO CPX.TO NPI.TO BEP-UN.TO",
  "XMA.TO": "NTR.TO TECK-B.TO FM.TO ABX.TO AEM.TO WPM.TO FNV.TO K.TO CCO.TO LUN.TO",
  "XGD.TO": "ABX.TO AEM.TO WPM.TO FNV.TO K.TO AGI.TO LUG.TO ELD.TO IMG.TO",
};
const FEWEST_PEERS = 5;

export type PickersResult = {
  yours: number;
  /** What everyone else gained, lowest first */
  others: number[];
  /** Whether that's every way to pick, when there are few enough to go through them all */
  isEveryWay: boolean;
  /** With one company there's nothing to draw: just the others like it, best first */
  ranked: { symbol: string; gain: number }[] | null;
  /** How many different companies they picked from */
  companies: number;
  /** Your companies that weren't part of it, for want of enough others like them */
  leftOut: string[];
};

/** What the money in one holding would have gained in another company, or null when that one wasn't trading yet. */
export function gainOf(trades: Trade[], dates: string[], own: (date: string) => number, other: DailyClose[]): number | null {
  const lots = lotsOf(trades, dates);
  if (lots.length === 0 || other.length === 0) return null;
  const priceOn = lookup(other);
  let gain = 0;
  for (const lot of lots) {
    const [from, to] = [dates[lot.from], dates[lot.to]];
    if (other[0].date > from) return null;
    gain += lot.shares * own(from) * (priceOn(to) / priceOn(from) - 1);
  }
  return gain;
}

/** Everyone draws one company for each holding, never the same one twice. The seed makes a second look agree with the first. */
export function draw(choices: { symbol: string; gain: number }[][], people = PICKERS): number[] {
  let state = 20261223;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: people }, () => {
    const taken = new Set<string>();
    return choices.reduce((sum, options) => {
      const free = options.filter(({ symbol }) => !taken.has(symbol));
      const pick = (free.length > 0 ? free : options)[Math.floor(random() * (free.length || options.length))];
      taken.add(pick.symbol);
      return sum + pick.gain;
    }, 0);
  }).sort((a, b) => a - b);
}

/** Every way to pick a different company for each holding, or null when there are more than PICKERS. */
export function everyWay(choices: { symbol: string; gain: number }[][]): number[] | null {
  let ways = [{ taken: [] as string[], gain: 0 }];
  for (const options of choices) {
    if (ways.length * options.length > PICKERS * 2) return null;
    ways = ways.flatMap((way) => options.filter(({ symbol }) => !way.taken.includes(symbol)).map(({ symbol, gain }) => ({ taken: [...way.taken, symbol], gain: way.gain + gain })));
  }
  return ways.length === 0 || ways.length > PICKERS ? null : ways.map((way) => way.gain).sort((a, b) => a - b);
}

/** A few at a time, so a big portfolio doesn't ask Yahoo for a hundred companies at once. */
async function inTurn<T, R>(items: T[], work: (item: T) => Promise<R>, atOnce = 8): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await work(items[at]);
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  return results;
}

/** null when too few prices arrive to compare with. */
export async function playRandomPickers(holdings: HoldingMoves[], trades: Trade[], currency: Currency, usdToCad: DailyClose[], range: "2y" | "10y"): Promise<PickersResult | null> {
  const picked = holdings.filter((holding) => holding.fund && PEERS[holding.fund]);
  const symbols = [...new Set(picked.flatMap((holding) => PEERS[holding.fund!].split(" ")))];
  const downloaded = await inTurn(symbols, async (symbol) => {
    const { closes, dividends } = await fetchDailyHistory(symbol, range);
    const rates = ratesBetween(symbol.endsWith(".TO") ? "CAD" : "USD", currency, usdToCad);
    const rateOn = rates && lookup(rates);
    const grown = withDividends(closes, dividends);
    return [symbol, rateOn ? grown.map(({ date, close }) => ({ date, close: close * rateOn(date) })) : grown] as const;
  });
  const prices = new Map(downloaded);

  let yours = 0;
  const choices: { symbol: string; gain: number }[][] = [];
  const symbolOf = (holding: HoldingMoves) => formatYahooSymbol(holding.stock.symbol, holding.stock.sector, holding.stock.currency);
  const leftOut = holdings.filter((holding) => holding.isCompany && !picked.includes(holding)).map((holding) => holding.stock.symbol);
  const used = new Set<string>();
  for (const holding of picked) {
    const own = trades.filter((trade) => trade.symbol === holding.stock.symbol);
    const dates = holding.closes.map((close) => close.date);
    const priceOn = lookup(holding.closesInAccount);
    const gain = gainOf(own, dates, priceOn, holding.grownInAccount);
    const options = PEERS[holding.fund!].split(" ").flatMap((symbol) => {
      if (picked.length === 1 && symbol === symbolOf(holding)) return [];
      const other = gainOf(own, dates, priceOn, prices.get(symbol)!);
      return other === null ? [] : [{ symbol, gain: other }];
    });
    if (gain === null) continue;
    if (options.length < FEWEST_PEERS) {
      leftOut.push(holding.stock.symbol);
      continue;
    }
    yours += gain;
    choices.push(options);
    options.forEach(({ symbol }) => used.add(symbol));
  }
  if (choices.length === 0) return null;
  const every = everyWay(choices);
  const ranked = choices.length === 1 ? choices[0].sort((a, b) => b.gain - a.gain) : null;
  return { yours, others: every ?? draw(choices), isEveryWay: every !== null, ranked, companies: used.size, leftOut };
}
