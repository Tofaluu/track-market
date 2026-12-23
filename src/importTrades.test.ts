import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTrades, readTrades } from "./importTrades";

describe("readTrades", () => {
  it("reads a plain file and leaves out what isn't a trade", () => {
    const { rows, ignored } = readTrades("Date,Symbol,Action,Quantity,Price,Currency\n2025-03-04,NVDA,BUY,10,117.5,USD\n2025-06-01,NVDA,Dividend,,,USD\n2025-07-02,RY,Sell,5,$180.20,CAD\n");
    expect(rows).toEqual([
      { date: "2025-03-04", symbol: "NVDA", trade_type: "BUY", quantity: 10, price: 117.5, currency: "USD" },
      { date: "2025-07-02", symbol: "RY", trade_type: "SELL", quantity: 5, price: 180.2, currency: "CAD" },
    ]);
    expect(ignored).toBe(1);
  });

  it("copes with quoted cells, notes above the header, negative shares and amounts instead of prices", () => {
    const { rows } = readTrades('"Account, main"\r\n"Transaction Date","Type","Symbol","Description","Quantity","Net Amount"\r\n"02/28/2025","Sold","AAPL","Apple ""Inc"", common","-10","(2,418.40)"');
    expect(rows).toEqual([{ date: "2025-02-28", symbol: "AAPL", trade_type: "SELL", quantity: 10, price: 241.84, currency: undefined }]);
  });

  it("works out whether the day or the month comes first", () => {
    const file = (other: string) => readTrades(`Date;Ticker;Side;Shares\n05/02/2025;KO;Buy;1\n${other};KO;Buy;1`).rows[0].date;
    expect(file("25/02/2025")).toBe("2025-02-05");
    expect(file("02/25/2025")).toBe("2025-05-02");
  });

  it("says what's missing", () => {
    expect(() => readTrades("hello")).toThrow("Date, Symbol, Action and Quantity");
    expect(() => readTrades("Date,Symbol,Quantity\n2025-01-02,KO,1")).toThrow("Action");
    expect(() => readTrades("Date,Symbol,Action,Quantity\n2025-01-02,KO,Dividend,1")).toThrow("No buys or sells");
  });
});

describe("buildTrades", () => {
  afterEach(() => vi.restoreAllMocks());

  it("prices trades in CAD, finds the exchange, and starts with just enough cash", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const symbol = decodeURIComponent(String(url).split("/chart/")[1].split("?")[0]);
      if (symbol === "NOPE") return new Response("{}", { status: 404 });
      const timestamp = ["2025-01-02", "2025-03-04", "2025-12-01"].map((day) => Date.parse(`${day}T15:00:00Z`) / 1000);
      const close = symbol === "USDCAD=X" ? [1.44, 1.4, 1.38] : [10, 12, 20];
      const events = symbol === "SPLT" ? { splits: { a: { date: timestamp[2], numerator: 4, denominator: 1 } } } : undefined;
      const meta = { regularMarketPrice: close[2], regularMarketTime: timestamp[2], exchangeTimezoneName: "America/New_York" };
      return new Response(JSON.stringify({ chart: { result: [{ meta, timestamp, events, indicators: { quote: [{ close }] } }] } }));
    });
    const row = (symbol: string, trade_type: "BUY" | "SELL", quantity: number, price?: number, currency?: string, date = "2025-03-04") => ({ date, symbol, trade_type, quantity, price, currency });
    const { trades, startingCash, skipped } = await buildTrades(
      [
        row("RY", "BUY", 10, 150, "USD"),
        row("AC", "BUY", 10, 20, "CAD"),
        row("SPLT", "BUY", 1),
        // Four of today's shares, so all of them
        row("SPLT", "SELL", 4, 25, "USD", "2025-12-01"),
        row("NOPE", "BUY", 1, 5),
        row("KO", "SELL", 3, 60, "USD"),
      ],
      new Date("2026-01-05"),
    );
    // SPLT closed at 12 in today's shares, which was 48 for one of the shares of that day
    expect(trades.map(({ symbol, price }) => [symbol, price])).toEqual(expect.arrayContaining([["RY.US", 210], ["AC.TO", 20], ["SPLT", 67.2], ["SPLT", 34.5]]));
    expect(trades).toHaveLength(4);
    expect(startingCash).toBe(2100 + 200 + 67.2);
    expect(skipped).toEqual(["NOPE (not found)", "KO (sold more than the file shows being bought)"]);
  });
});
