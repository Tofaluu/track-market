import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDailyCloses, fetchDailyHistory, fetchHeadlines, fetchPriceChart, fetchQuote, formatYahooSymbol, partsOfSplit, searchListings } from "./yahooFinance";

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const chart = (meta: Record<string, unknown>, closes: (number | null)[] = [], timestamps: number[] = []) =>
  reply({ chart: { result: [{ meta, timestamp: timestamps, indicators: { quote: [{ close: closes }] } }] } });
const at = (iso: string) => Date.parse(iso) / 1000;

// As Yahoo sent it on December 23, 2026, before the market opened: the day before is still blank
const NVDA_DAYS = ["2026-12-18T14:30:00Z", "2026-12-21T14:30:00Z", "2026-12-22T14:30:00Z"].map(at);
const NVDA_META = {
  regularMarketPrice: 134.93, regularMarketTime: at("2026-12-22T21:00:01Z"), chartPreviousClose: 125.53,
  regularMarketChangePercent: -4.603, exchangeTimezoneName: "America/New_York", currency: "USD", longName: "NVIDIA Corporation",
};

const respond = (...replies: (Response | Error)[]) => {
  const mock = vi.spyOn(globalThis, "fetch");
  for (const item of replies) item instanceof Error ? mock.mockRejectedValueOnce(item) : mock.mockResolvedValueOnce(item);
  return mock;
};

afterEach(() => vi.restoreAllMocks());

describe("formatYahooSymbol", () => {
  it("finds the right exchange", () => {
    expect(formatYahooSymbol("xeqt")).toBe("XEQT.TO");
    expect(formatYahooSymbol("AC", "Airlines", "CAD")).toBe("AC.TO");
    expect(formatYahooSymbol("SHOP.TO")).toBe("SHOP.TO");
    expect(formatYahooSymbol("AAPL")).toBe("AAPL");
    expect(formatYahooSymbol("T.US")).toBe("T");
  });
});

describe("fetchQuote", () => {
  it("tries the next endpoint when one fails", async () => {
    const mock = respond(new Error("network down"), chart({ ...NVDA_META, chartPreviousClose: 141.44 }));
    expect(await fetchQuote("NVDA")).toMatchObject({ price: 134.93, change: -6.51, percentChange: -4.6, name: "NVIDIA Corporation" });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("has no quote when every endpoint fails or sends no price", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => chart({ currency: "USD" }));
    expect(await fetchQuote("AAPL")).toBeNull();
  });
});

describe("fetchPriceChart", () => {
  it("ends on the latest price even when Yahoo has left that day blank", async () => {
    // No daily prices to check the starting close against
    respond(chart(NVDA_META, [141.22, 141.44, null], NVDA_DAYS), chart({}));
    vi.mocked(fetch).mockResolvedValue(new Response("{}", { status: 404 }));
    const loaded = await fetchPriceChart("NVDA", "1M");
    expect(loaded?.points.map((point) => [point.dateStr, point.price])).toEqual([["Dec 18", 141.22], ["Dec 21", 141.44], ["Dec 22", 134.93]]);
    expect(loaded?.startingClose).toBe(125.53);
  });

  it("starts from the close before the first day, which Yahoo gets wrong for Toronto", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      String(url).includes("range=6mo") ? chart({ ...NVDA_META, chartPreviousClose: 152.97 }, [152.97, 155], NVDA_DAYS.slice(1)) : chart(NVDA_META, [151.58, 152.97, 155], NVDA_DAYS),
    );
    expect((await fetchPriceChart("SHOP.TO", "6M"))?.startingClose).toBe(151.58);
  });

  it("drops blank ticks inside a day", async () => {
    respond(chart(NVDA_META, [135.1, null, 134.93], [1_798_059_600, 1_798_059_900, 1_798_060_200]));
    expect((await fetchPriceChart("NVDA", "1D"))?.points.map((point) => point.price)).toEqual([135.1, 134.93]);
  });
});

describe("fetchDailyCloses", () => {
  it("fills in yesterday while Yahoo still has it blank", async () => {
    // As sent at 11 on December 23, an hour and a half after the market opened
    const now = { ...NVDA_META, regularMarketPrice: 135.62, regularMarketTime: at("2026-12-23T16:00:54Z") };
    const days = [...NVDA_DAYS, at("2026-12-23T14:30:00Z")];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => (String(url).includes("range=1d") ? chart({ ...now, previousClose: 134.93 }) : chart(now, [141.22, 141.44, null, 135.62], days)));
    expect((await fetchDailyCloses("NVDA", "10y")).slice(-3)).toEqual([
      { date: "2026-12-21", close: 141.44 },
      { date: "2026-12-22", close: 134.93 },
      { date: "2026-12-23", close: 135.62 },
    ]);
    expect((await fetchPriceChart("NVDA", "5Y"))?.points.slice(-2).map((point) => point.price)).toEqual([134.93, 135.62]);
  });

  it("tells a company it can't find from a request that failed", async () => {
    const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 404 }));
    expect((await fetchDailyHistory("GONE1", "10y")).isUnanswered).toBeUndefined();
    mock.mockImplementation(async () => new Response("Too Many Requests", { status: 429 }));
    expect((await fetchDailyHistory("BUSY1", "10y")).isUnanswered).toBe(true);
  });

  it("doesn't count the latest day twice once Yahoo fills it in", async () => {
    respond(chart(NVDA_META, [141.22, 141.44, 134.9], NVDA_DAYS));
    expect(await fetchDailyCloses("NVDA", "2y")).toEqual([
      { date: "2026-12-18", close: 141.22 },
      { date: "2026-12-21", close: 141.44 },
      { date: "2026-12-22", close: 134.93 },
    ]);
  });

  it("dates currencies in London, where their day begins, and keeps the full rate", async () => {
    const meta = { regularMarketPrice: 1.43678, regularMarketTime: at("2026-12-23T08:48:00Z"), exchangeTimezoneName: "Europe/London" };
    respond(chart(meta, [1.4371, 1.4344], [at("2026-12-22T00:00:00Z"), at("2026-12-23T00:00:00Z")]));
    expect(await fetchDailyCloses("USDCAD=X", "2y")).toEqual([
      { date: "2026-12-22", close: 1.4371 },
      { date: "2026-12-23", close: 1.43678 },
    ]);
  });

  it("asks again after a failure instead of remembering it", async () => {
    respond(new Error("offline"), new Error("offline"), chart(NVDA_META, [141.22], [NVDA_DAYS[0]]));
    expect(await fetchDailyCloses("RETRY", "2y")).toEqual([]);
    expect(await fetchDailyCloses("RETRY", "2y")).toHaveLength(2);
  });
});

describe("searchListings", () => {
  const listing = (symbol: string, exchange: string, extra = {}) => ({ symbol, exchange, quoteType: "EQUITY", longname: symbol, industryDisp: "Telecom Services", sectorDisp: "Communication Services", ...extra });

  it("keeps US and Canadian listings and tells companies with the same letters apart", async () => {
    respond(reply({ quotes: [listing("T", "NYQ"), listing("T.TO", "TOR"), listing("AC.TO", "TOR"), listing("7203.T", "JPX"), listing("BTC-USD", "CCC", { quoteType: "CRYPTOCURRENCY" })] }));
    expect((await searchListings("t"))?.map(({ symbol, currency }) => [symbol, currency])).toEqual([["T.US", "USD"], ["T", "CAD"], ["AC.TO", "CAD"]]);
  });

  it("tells no results apart from no connection", async () => {
    respond(reply({ quotes: [] }));
    expect(await searchListings("zzzqqq")).toEqual([]);
    respond(new Error("offline"), new Error("offline"));
    expect(await searchListings("toyota")).toBeNull();
  });
});

it("fetchHeadlines keeps only safe links about the company, newest first", async () => {
  const story = (title: string, providerPublishTime: number, relatedTickers: string[], link = "https://finance.yahoo.com/a") => ({ title, providerPublishTime, relatedTickers, link, publisher: "Reuters" });
  respond(reply({ news: [story("Nvidia old", 1, ["NVDA"]), story("other", 5, ["AMD"]), story("Nvidia new", 3, ["AMD", "NVDA"]), story("Asian markets rise", 6, ["NVDA"]), story("Nvidia bad", 4, ["NVDA"], "javascript:alert(1)")] }));
  expect((await fetchHeadlines("NVDA", "NVIDIA")).map((headline) => headline.title)).toEqual(["Nvidia new", "Nvidia old"]);
});

it("tells splits, spin-offs and merged fund units apart, even two on one day", () => {
  const parts = (to: number, from: number, isCanadian = false) => partsOfSplit(to, from, isCanadian);
  expect(parts(10, 1)).toEqual({ split: 10, spinOff: 1, merged: 1 });
  expect(parts(1253, 1000)).toEqual({ split: 1, spinOff: 1.253, merged: 1 });
  expect(parts(994, 1000, true)).toEqual({ split: 1, spinOff: 1, merged: 0.994 });
  // Honeywell in 2026 and DuPont in 2019
  expect(parts(1907, 2000)).toMatchObject({ split: 0.5, spinOff: expect.closeTo(1.907, 9) });
  expect(parts(4725, 10000)).toMatchObject({ split: 1 / 3, spinOff: expect.closeTo(1.4175, 9) });
});
