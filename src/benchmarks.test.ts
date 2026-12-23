import { expect, it } from "vitest";
import { benchmarksFor, isBroadFund } from "./benchmarks";
import { GLOBAL_TICKER_DIRECTORY, stockFromSymbol } from "./tickerDatabase";

const fundFor = (symbol: string, sector: string, currency = "USD") => benchmarksFor({ symbol, name: symbol, sector, currency })?.sector?.symbol;

it("goes by Yahoo's sector, not by words inside the industry", () => {
  expect(fundFor("TMO", "Diagnostics & Research · Healthcare")).toBe("XLV");
  expect(fundFor("WELL", "REIT—Healthcare Facilities · Real Estate")).toBe("XLRE");
  expect(fundFor("EBAY", "Internet Retail · Consumer Cyclical")).toBe("XLY");
  expect(fundFor("MU", "Semiconductors · Technology")).toBe("SMH");
  expect(fundFor("EAM.V", "Gold · Basic Materials", "CAD")).toBe("XGD.TO");
});

it("has a sector for every company in the directory", () => {
  const missing = GLOBAL_TICKER_DIRECTORY.filter(({ symbol }) => {
    const benchmarks = benchmarksFor(stockFromSymbol(symbol));
    return benchmarks && !benchmarks.sector;
  });
  expect(missing).toEqual([]);
});

it("counts only whole-market funds as the market", () => {
  const broad = (symbol: string, name = symbol) => isBroadFund({ symbol, name, sector: "ETF" });
  expect(["VTI", "VOO", "XEQT.TO", "XIC.TO"].filter((symbol) => !broad(symbol))).toEqual([]);
  expect(["QQQ", "IWM", "VWO", "XEF.TO"].filter((symbol) => broad(symbol))).toEqual([]);
  expect(broad("BND", "Vanguard Total Bond Market Index Fund ETF Shares")).toBe(false);
  expect(broad("XBI", "State Street SPDR S&P Biotech ETF")).toBe(false);
});

it("compares a Canadian receipt for a US share with the US market", () => {
  const receipt = { symbol: "AAPL.TO", name: "Apple Inc. (CDR)", sector: "Consumer Electronics · Technology", currency: "CAD" };
  expect(benchmarksFor(receipt)).toMatchObject({ market: { symbol: "SPY" }, sector: { symbol: "XLK" } });
  expect(benchmarksFor({ ...receipt, name: "Apple Inc." })).toMatchObject({ market: { symbol: "XIC.TO" } });
});

it("treats a US fund listed in Toronto in US dollars like the one in Canadian dollars", () => {
  expect(isBroadFund({ symbol: "ZSP-U.TO", name: "BMO S&P 500", sector: "ETF" })).toBe(true);
  expect(stockFromSymbol("ZSP-U.TO").currency).toBe("USD");
});

it("compares foreign companies with what they really follow", () => {
  expect(fundFor("BABA", "Internet Retail · Consumer Cyclical")).toBe("KWEB");
  expect(benchmarksFor(stockFromSymbol("BABA"))?.sector?.symbol).toBe("KWEB");
  expect(fundFor("AZN", "Drug Manufacturers—General · Healthcare")).toBe("XLV");
  // The same letters in Toronto are another company
  expect(fundFor("NU.TO", "Software—Application · Technology", "CAD")).toBe("XIT.TO");
});
