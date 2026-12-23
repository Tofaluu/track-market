import type { Trade } from "./ledger";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTrades, combine, readTrades } from "./importTrades";
import type { Currency } from "./stocks";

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

  const first = (file: string) => readTrades(file).rows[0];

  it("reads the layouts of common brokers", () => {
    const nvda = { symbol: "NVDA", trade_type: "BUY", quantity: 10, date: "2025-06-12" };
    expect(first('"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"\n"6/12/2025","6/12/2025","6/13/2025","NVDA","NVIDIA\nCUSIP: 67066G104","Buy","10","$144.10","($1,441.00)"')).toMatchObject({ ...nvda, price: 144.1 });
    expect(first("Run Date,Action,Symbol,Description,Type,Quantity,Price ($),Commission ($),Amount ($),Settlement Date\n06/12/2025,YOU BOUGHT NVIDIA CORP (NVDA) (Cash),NVDA,NVIDIA CORP,Cash,10,144.1,,-1441,06/13/2025")).toMatchObject({ ...nvda, price: 144.1 });
    expect(first("Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,Proceeds\nTrades,Data,Order,Stocks,USD,NVDA,\"2025-06-12, 10:01:02\",10,144.1,-1441\nTrades,SubTotal,,Stocks,USD,NVDA,,10,,-1441")).toMatchObject({ ...nvda, price: 144.1, currency: "USD" });
    expect(first("Symbol,TradeDate,Buy/Sell,Quantity,TradePrice,CurrencyPrimary\nNVDA,20250612,BUY,10,144.1,USD")).toMatchObject({ ...nvda, price: 144.1 });
    expect(first("Transaction Date,Settlement Date,Action,Symbol,Description,Quantity,Price,Gross Amount,Net Amount,Currency,Activity Type\n2025-06-12 12:00:00 AM,2025-06-13 12:00:00 AM,Buy,NVDA,NVIDIA,10.00000,144.10,-1441,-1441,USD,Trades")).toMatchObject({ ...nvda, currency: "USD" });
  });

  it("reads a sale of class B shares as a sale", () => {
    expect(first("Run Date,Action,Symbol,Quantity,Price ($)\n06/12/2025,YOU SOLD HUBBELL INC CLASS B (HUBB) (Cash),HUBB,-4,390")).toMatchObject({ trade_type: "SELL", quantity: 4 });
  });

  it("skips past a table of holdings to the trades", () => {
    const vanguard = "Account Number,Investment Name,Symbol,Shares,Share Price,Total Value\n1,VTI,VTI,10,300,3000\n\nAccount Number,Trade Date,Settlement Date,Transaction Type,Transaction Description,Investment Name,Symbol,Shares,Share Price,Principal Amount\n1,2025-06-12,2025-06-13,Buy,Buy,VTI,VTI,10,290,-2900";
    expect(readTrades(vanguard).rows).toEqual([{ date: "2025-06-12", symbol: "VTI", trade_type: "BUY", quantity: 10, price: 290, currency: undefined }]);
    const statement = 'Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity\nOpen Positions,Data,Summary,Stocks,USD,NVDA,10\nTrades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price\nTrades,Data,Order,Stocks,USD,NVDA,"2025-06-12, 10:01:02",-10,144.1\nDividends,Header,Currency,Date,Description,Amount\nDividends,Data,USD,2025-07-01,NVDA,1';
    expect(readTrades(statement).rows).toMatchObject([{ symbol: "NVDA", trade_type: "SELL" }]);
  });

  it("takes column names in any style", () => {
    expect(first("transaction_date,activity_type,activity_sub_type,symbol,quantity,unit_price,currency\n2025-06-12,Trade,BUY,NVDA,10,144.1,USD")).toMatchObject({ trade_type: "BUY", price: 144.1 });
    expect(first("TransactionDate,TransactionType,SecurityType,Symbol,Quantity,Amount,Price,Commission\n06/12/25,Sold,EQ,NVDA,-10,1441,144.1,0")).toMatchObject({ date: "2025-06-12", trade_type: "SELL", quantity: 10 });
    expect(first("Date,Activity,Symbol,Symbol Description,Quantity,Price,Settlement Date,Account,Value,Currency\n\"June 12, 2025\",Buy,.VFV,VANGUARD S&P 500,10,150,\"June 13, 2025\",1,-1500,CAD")).toMatchObject({ date: "2025-06-12", symbol: "VFV", currency: "CAD" });
  });

  it("counts an Interactive Brokers order once, not again for the lots it closed", () => {
    const header = "Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price";
    const row = (kind: string, quantity: number) => `Trades,Data,${kind},Stocks,USD,AAPL,"2025-06-12, 10:01:02",${quantity},200`;
    expect(readTrades([header, row("Order", 10), row("Trade", 10), row("Order", -5), row("ClosedLot", 5)].join("\n")).rows.map((r) => [r.trade_type, r.quantity])).toEqual([["BUY", 10], ["SELL", 5]]);
  });

  it("reads tastytrade and Trading 212, and leaves out cash sweeps and other currencies", () => {
    expect(first("Date,Type,Sub Type,Action,Symbol,Instrument Type,Description,Value,Quantity,Average Price\n2025-06-12T10:01:02-0400,Trade,Buy to Open,BUY_TO_OPEN,NVDA,Equity,Bought 10 NVDA,-1441,10,-144.10")).toMatchObject({ trade_type: "BUY", price: 144.1 });
    const t212 = "Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share)\nMarket buy,2025-06-12 14:01:02,US67066G1040,NVDA,Nvidia,2.5,144.10,USD\nMarket sell,2025-06-13 14:01:02,GB00BH4HKS39,VOD,Vodafone,10,75.1,GBX";
    expect(readTrades(t212).rows).toMatchObject([{ symbol: "NVDA", quantity: 2.5, price: 144.1, currency: "USD" }]);
    expect(readTrades("Date,Symbol,Action,Quantity\n2025-06-12,VMFXX,Buy,500\n2025-06-12,VTI,Buy,1").rows).toHaveLength(1);
  });

  it("counts fees, shares moved in, and money changed through DLR", () => {
    const { rows } = readTrades(
      "Transaction Date,Action,Symbol,Quantity,Price,Commission,SEC Fee,Fees,Currency\n" +
        "2025-06-12,Buy,DLR.TO,1000,13.7,-4.95,0,-3.5,CAD\n2025-06-16,Sell,DLR.U.TO,1000,10.1,0,0,0,USD\n2025-06-17,Transfer (incoming),VTI,12,0,0,0,0,USD",
    );
    expect(rows).toMatchObject([
      { symbol: "DLR.TO", trade_type: "BUY", fee: 8.45, currency: "CAD" },
      { symbol: "DLR.TO", trade_type: "SELL", price: 10.1, currency: "USD" },
      { symbol: "VTI", trade_type: "BUY", quantity: 12, isTransfer: true },
    ]);
  });

  it("knows a short sale by Interactive Brokers' codes, and names what it can't cover", () => {
    const { rows, shorts, foreign } = readTrades(
      "Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,Comm/Fee,Code\n" +
        'Trades,Data,Order,Stocks,USD,TSLA,"2025-06-12, 10:00:00",-10,320,-1,O\nTrades,Data,Order,Stocks,USD,TSLA,"2025-06-20, 10:00:00",10,310,-1,C\n' +
        'Trades,Data,Order,Stocks,USD,KO,"2025-06-12, 10:00:00",10,70,-1,O;P\nTrades,Data,Order,Stocks,USD,KO,"2025-06-20, 10:00:00",-10,71,-1,C\nTrades,Data,Order,Stocks,EUR,SAP,"2025-06-20, 10:00:00",5,250,-1,O',
    );
    expect(rows.map((row) => [row.symbol, row.trade_type])).toEqual([["KO", "BUY"], ["KO", "SELL"]]);
    expect(shorts).toBe(2);
    expect(foreign).toEqual([expect.stringContaining("SAP (bought in EUR")]);
  });

  it("takes back a cancelled trade", () => {
    const { rows } = readTrades("Date,Symbol,Action,Quantity,Price\n2025-06-12,KO,Buy,10,70\n2025-06-13,KO,Cancel Buy,-10,70\n2025-06-13,KO,Buy,8,71");
    expect(rows).toMatchObject([{ trade_type: "BUY", quantity: 8 }]);
  });

  it("says when a date could be read two ways", () => {
    const file = "Date,Symbol,Action,Quantity\n04/03/2025,KO,Buy,1";
    expect(readTrades(file)).toMatchObject({ unclearDate: "04/03/2025", rows: [{ date: "2025-04-03" }] });
    expect(readTrades(file, true).rows[0].date).toBe("2025-03-04");
    expect(readTrades(file + "\n04/22/2025,KO,Buy,1", true)).toMatchObject({ unclearDate: undefined, rows: [{ date: "2025-04-03" }, {}] });
  });

  it("leaves out both halves of a short sale", () => {
    const file = readTrades("Date,Symbol,Action,Quantity\n2025-06-12,AAPL,Sell Short,5\n2025-06-20,AAPL,Buy to Cover,5\n2025-06-20,SH,YOU BOUGHT PROSHARES SHORT S&P500,3");
    expect(file.rows).toMatchObject([{ symbol: "SH", trade_type: "BUY" }]);
    expect(file.shorts).toBe(2);
  });

  it("leaves out orders that never went through, and options", () => {
    const { rows, ignored } = readTrades("Symbol,Side,Status,Filled,Total Qty,Price,Avg Price,Filled Time\nNVDA,Buy,Filled,10,12,145,144.1,06/12/2025 10:00:00 EDT\nNVDA,Buy,Cancelled,0,5,140,,\nAAPL,Sell,Cancelled,5,5,200,200,06/12/2025 10:00:00 EDT");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ quantity: 10, price: 144.1 });
    expect(ignored).toBe(2);
  });

  it("reads negative quantities as sales when there's no action", () => {
    expect(readTrades("Date,Symbol,Quantity,Price\n2025-01-02,KO,10,60\n2025-02-03,KO,-4,62").rows.map((row) => row.trade_type)).toEqual(["BUY", "SELL"]);
  });

  it("reads European numbers and dates", () => {
    expect(first("Date;Symbol;Action;Quantity;Price\n12.06.2025;NVDA;Buy;10;144,10")).toMatchObject({ date: "2025-06-12", price: 144.1 });
    expect(first("Date;Symbol;Action;Quantity;Price\n12.06.2025;BKNG;Buy;1;5.144,105")).toMatchObject({ price: 5144.105 });
    expect(first('Date,Symbol,Action,Quantity,Price\n2025-06-12,BKNG,Buy,1,"5,144"')).toMatchObject({ price: 5144 });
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

  it("sells what the file shows, when a sale is for more, and carries old trades in", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const symbol = decodeURIComponent(String(url).split("/chart/")[1].split("?")[0]);
      if (/\.TO$/.test(symbol)) return new Response("{}", { status: 404 });
      const timestamp = ["2016-06-01", "2025-01-06"].map((day) => Date.parse(`${day}T15:00:00Z`) / 1000);
      const events = String(url).includes("range=max") ? { splits: { a: { date: Date.parse("2015-05-05T15:00:00Z") / 1000, numerator: 2, denominator: 1 } } } : undefined;
      const close = symbol === "USDCAD=X" ? [1.3, 1.4] : [50, 60];
      const meta = { regularMarketPrice: close[1], regularMarketTime: timestamp[1], exchangeTimezoneName: "America/New_York" };
      return new Response(JSON.stringify({ chart: { result: [{ meta, timestamp, events, indicators: { quote: [{ close }] } }] } }));
    });
    const row = (date: string, trade_type: "BUY" | "SELL", quantity: number) => ({ date, symbol: "KO", trade_type, quantity, price: 60, currency: "USD" as const });
    // 50 shares, doubled by a split from before the daily prices start
    const { trades, skipped, splits } = await buildTrades([row("2014-03-03", "BUY", 50), row("2025-01-06", "SELL", 104.312)], new Date("2026-01-05"));
    expect(skipped).toEqual([]);
    const combined = combine([], trades, splits);
    expect(combined.trades).toMatchObject([{ quantity: 100, usd: 50, warning: expect.stringContaining("looks back 9 years") }, { trade_type: "SELL", quantity: expect.closeTo(100, 9) }]);
    expect(combined.leftOut).toEqual(["4.312 KO (sold more than the file shows being bought)"]);
  });

  it("finds a company under the letters it has now, but only for trades from before the change", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const symbol = decodeURIComponent(String(url).split("/chart/")[1].split("?")[0]);
      if (/\.TO$/.test(symbol)) return new Response("{}", { status: 404 });
      const timestamp = ["2021-01-04", "2025-01-06"].map((day) => Date.parse(`${day}T15:00:00Z`) / 1000);
      const close = symbol === "USDCAD=X" ? [1.3, 1.4] : [270, 600];
      const meta = { regularMarketPrice: close[1], regularMarketTime: timestamp[1], exchangeTimezoneName: "America/New_York" };
      return new Response(JSON.stringify({ chart: { result: [{ meta, timestamp, indicators: { quote: [{ close }] } }] } }));
    });
    const row = (date: string, price: number) => ({ date, symbol: "FB", trade_type: "BUY" as const, quantity: 1, price });
    const { trades } = await buildTrades([row("2021-01-04", 270), row("2025-01-06", 600)], new Date("2026-01-05"));
    expect(trades.map((trade) => [trade.id, trade.symbol]).sort()).toEqual([["import-0", "META"], ["import-1", "FB"]]);
  });

  it("prices trades in both currencies and flags ones that look wrong", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const symbol = decodeURIComponent(String(url).split("/chart/")[1].split("?")[0]);
      if (/^NOPE|^(KO|PEP|SPLT)\.TO/.test(symbol)) return new Response("{}", { status: 404 });
      const timestamp = ["2025-01-02", "2025-03-04", "2025-12-01"].map((day) => Date.parse(`${day}T15:00:00Z`) / 1000);
      const close = symbol === "USDCAD=X" ? [1.44, 1.4, 1.38] : [10, 12, 20];
      const events = symbol === "SPLT" ? { splits: { a: { date: timestamp[2], numerator: 4, denominator: 1 } } } : undefined;
      const meta = { regularMarketPrice: close[2], regularMarketTime: timestamp[2], exchangeTimezoneName: "America/New_York" };
      return new Response(JSON.stringify({ chart: { result: [{ meta, timestamp, events, indicators: { quote: [{ close }] } }] } }));
    });
    const row = (symbol: string, trade_type: "BUY" | "SELL", quantity: number, price?: number, currency?: Currency, date = "2025-03-04") => ({ date, symbol, trade_type, quantity, price, currency });
    const { trades, skipped, splits } = await buildTrades(
      [
        row("RY", "BUY", 10, 12, "USD"),
        row("SPLT", "BUY", 1),
        // Four of today's shares, so all of them
        row("SPLT", "SELL", 4, 25, "USD", "2025-12-01"),
        row("NOPE", "BUY", 1, 5),
        row("KO", "SELL", 3, 12, "USD"),
        row("PEP", "BUY", 1, 120, "USD"),
      ],
      new Date("2026-01-05"),
    );
    const of = (symbol: string) => trades.filter((trade) => trade.symbol === symbol);
    expect(of("RY.US")[0].usd).toBe(12);
    expect(of("RY.US")[0].price).toBeCloseTo(16.8);
    // SPLT closed at 12 in today's shares, which was 48 for one of the shares of that day
    expect(of("SPLT").map((trade) => trade.usd)).toEqual([48, 25]);
    expect(of("PEP")[0].warning).toContain("closed at 12.00 USD");
    expect(skipped).toEqual(["NOPE (no prices: taken over, delisted, or not a US or Canadian stock)"]);
    const combined = combine([], trades, splits);
    expect(combined.trades).toHaveLength(4);
    expect(combined.leftOut).toEqual(["3 KO (sold more than the file shows being bought)"]);
  });

  it("tells AT&T from Telus by the price paid, and puts weekend dates on the last trading day", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const symbol = decodeURIComponent(String(url).split("/chart/")[1].split("?")[0]);
      const price = { "USDCAD=X": 1.4, T: 28, "T.TO": 21 }[symbol];
      if (!price) return new Response("{}", { status: 404 });
      const timestamp = ["2025-06-12", "2025-06-13", "2025-06-16"].map((day) => Date.parse(`${day}T15:00:00Z`) / 1000);
      const meta = { regularMarketPrice: price, regularMarketTime: timestamp[2], exchangeTimezoneName: "America/New_York" };
      return new Response(JSON.stringify({ chart: { result: [{ meta, timestamp, indicators: { quote: [{ close: [price, price, price] }] } }] } }));
    });
    const row = (price: number) => ({ date: "2025-06-14", symbol: "T", trade_type: "BUY" as const, quantity: 1, price });
    const now = new Date("2026-01-05");
    const [american] = (await buildTrades([row(28.1)], now)).trades;
    expect(american).toMatchObject({ symbol: "T.US", usd: 28.1, created_at: "2025-06-13T20:00:00.000Z" });
    expect((await buildTrades([row(20.9)], now)).trades[0]).toMatchObject({ symbol: "T", price: 20.9 });
  });
});

describe("combine", () => {
  let next = 0;
  const trade = (day: string, trade_type: "BUY" | "SELL", quantity: number, more: Partial<Trade> = {}): Trade => ({ id: `t${next++}`, created_at: `${day}T20:00:00.000Z`, symbol: "NVDA", trade_type, quantity, price: 140, usd: 100, ...more });
  const moved = (day: string, side: "BUY" | "SELL", quantity: number) => trade(day, side, quantity, { isTransfer: true });
  const left = (trades: Trade[]) => trades.reduce((sum, { trade_type, quantity }) => sum + (trade_type === "BUY" ? quantity : -quantity), 0);

  it("follows shares from one broker to another, whichever file comes first", () => {
    const first = [trade("2025-01-06", "BUY", 10), moved("2025-03-03", "SELL", 10)];
    const second = [moved("2025-03-07", "BUY", 10), trade("2025-06-02", "SELL", 10, { price: 200 })];
    const alone = combine([], first, {});
    expect(left(alone.trades)).toBe(10);
    expect(alone.notes[0]).toContain("still count as yours");
    for (const both of [combine(alone.trades, second, {}), combine(combine([], second, {}).trades, first, {}), combine([], [...first, ...second], {})]) {
      expect(both.trades.map((kept) => [kept.trade_type, kept.isTransfer ?? false])).toEqual([["BUY", false], ["SELL", false]]);
      expect(both.leftOut).toEqual([]);
    }
  });

  it("sells shares bought at another broker", () => {
    const here = [trade("2025-01-06", "BUY", 10)];
    expect(left(combine(here, [trade("2025-06-02", "SELL", 4)], {}).trades)).toBe(6);
    // Four of today's shares, when each of the ten became four
    expect(combine(here, [trade("2025-06-02", "SELL", 40)], { NVDA: [{ date: "2025-03-03", ratio: 4 }] }).leftOut).toEqual([]);
  });

  it("counts a trade that's already here once, unless it was in another account", () => {
    const here = [trade("2025-01-06", "BUY", 10)];
    const file = [trade("2025-01-06", "BUY", 10), trade("2025-01-06", "BUY", 10)];
    expect(combine(here, file, {})).toMatchObject({ added: 1, repeats: 1 });
    expect(combine(here, file, {}, true).added).toBe(2);
  });

  it("keeps shares moved in from a broker it knows nothing about", () => {
    expect(left(combine([trade("2025-01-06", "BUY", 3)], [moved("2025-03-03", "BUY", 10)], {}).trades)).toBe(10);
    expect(left(combine([], [moved("2025-03-03", "BUY", 10)], {}).trades)).toBe(10);
  });
});

it("reads which way shares moved from the words, the code or the sign", () => {
  const sides = (rows: string) => readTrades(`Date,Action,Symbol,Quantity\n${rows}`).rows.map((row) => [row.trade_type, row.isTransfer]);
  expect(sides("2025-01-06,TRANSFER_IN,KO,5\n2025-01-07,Transfer Out,KO,5\n2025-01-08,TF6,KO,-5\n2025-01-09,ACATI,KO,5")).toEqual([["BUY", true], ["SELL", true], ["SELL", true], ["BUY", true]]);
});

it("doesn't take a company's name for a transfer", () => {
  const { rows } = readTrades("Run Date,Action,Symbol,Quantity,Price ($)\n01/16/2025,YOU BOUGHT ENERGY TRANSFER L P COM UNIT (ET) (Cash),ET,100,19\n06/17/2025,YOU SOLD ENERGY TRANSFER L P COM UNIT (ET) (Cash),ET,-100,18\n06/18/2025,TRANSFERRED FROM TO BROKERAGE OPTION (KO) (Cash),KO,5,");
  expect(rows.map((row) => [row.symbol, row.trade_type, row.isTransfer])).toEqual([["ET", "BUY", undefined], ["ET", "SELL", undefined], ["KO", "BUY", true]]);
});

it("reads the action from a description when there's no column for it", () => {
  expect(readTrades("Transaction Date,Activity Description,Symbol,Quantity,Price\n2025-01-16,Buy,KO,3,60").rows[0]).toMatchObject({ trade_type: "BUY", quantity: 3 });
});

it("keeps shares an employer gave, and names the lines it can't read", () => {
  const { rows, unread } = readTrades("Date,Action,Symbol,Description,Quantity,Price\n03/20/2025,Stock Plan Activity,NVDA,NVIDIA,30,\n03/21/2025,Mandatory Reorg Exc,ACME,ACME,12,\n03/24/2025,Qualified Dividend,KO,COCA COLA,3,\n03/24/2025,SPL,NVDA,NVIDIA,90,\n03/25/2025,Journaled Shares,KO,COCA COLA,-3,");
  expect(rows).toEqual([
    { date: "2025-03-20", symbol: "NVDA", trade_type: "BUY", quantity: 30, isGrant: true },
    { date: "2025-03-25", symbol: "KO", trade_type: "SELL", quantity: 3, isTransfer: true },
  ]);
  expect(unread).toEqual(["12 ACME on 2025-03-21 (“Mandatory Reorg Exc” isn’t something TrackMarket can read)"]);
});

it("finds a fee that only shows in the total", () => {
  const read = (line: string) => readTrades(`Date,Symbol,Action,Quantity,Price,Value,Currency\n${line}`).rows[0].fee;
  expect(read("2025-03-04,RY,Buy,10,130.53,-1315.25,CAD")).toBeCloseTo(9.95);
  expect(read("2025-03-04,RY,Sell,10,130.53,1295.35,CAD")).toBeCloseTo(9.95);
  // Priced in US dollars and paid for in Canadian ones
  expect(read("2025-03-04,KO,Buy,1,70,-98,USD")).toBeUndefined();
});

it("keeps the currency of shares moved in, and says which column is missing", () => {
  expect(readTrades("Date,Symbol,Action,Quantity,Currency\n2025-03-04,T,TRANSFER_IN,300,CAD").rows[0]).toMatchObject({ isTransfer: true, currency: "CAD" });
  expect(() => readTrades("Trade Date,Action,Quantity,Price\n2025-03-04,Buy,3,150")).toThrow("no Symbol column");
});

it("leaves options out by name instead of reading them as shares", () => {
  const { rows, unread } = readTrades("Run Date,Action,Symbol,Quantity,Price\n03/03/2025,YOU BOUGHT OPENING TRANSACTION, -GM250321C50,5,1.2\n03/04/2025,YOU BOUGHT,KO,3,70");
  expect(rows.map((row) => row.symbol)).toEqual(["KO"]);
  expect(unread).toEqual(["5 GM options on 2025-03-03 (only shares are covered)"]);
});

it("doesn't mistake buying back a short for buying shares", () => {
  const short = readTrades("Date,Symbol,Side,Quantity,Price\n2025-03-03,F,Short,50,10\n2025-03-10,F,Buy,50,9\n2025-03-12,KO,Buy,3,70");
  expect(short.rows.map((row) => row.symbol)).toEqual(["KO"]);
  expect(short.shorts).toBe(2);
  // Ten more than were owed
  expect(readTrades("Date,Symbol,Side,Quantity,Price\n2025-03-03,F,Sell Short,50,10\n2025-03-10,F,Buy,60,9").rows).toMatchObject([{ symbol: "F", quantity: 10 }]);
});

it("reads shares handed out in a merger or spin-off", () => {
  const { rows } = readTrades("Date,Symbol,Action,Quantity\n2024-04-02,GEV,Spin-off,5\n2023-11-22,VMW,Stock Merger,-10");
  expect(rows).toMatchObject([{ symbol: "GEV", trade_type: "BUY", quantity: 5, isGrant: true }]);
});

it("looks up companies when a file lists names instead of letters", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (String(url).includes("/search")) return new Response(JSON.stringify({ quotes: [{ symbol: "BNS.TO", exchange: "TOR", quoteType: "EQUITY", longname: "Bank of Nova Scotia" }, { symbol: "BNS", exchange: "NYQ", quoteType: "EQUITY", longname: "Bank of Nova Scotia" }] }));
    const symbol = decodeURIComponent(String(url).split("/chart/")[1].split("?")[0]);
    const timestamp = ["2025-01-06", "2025-03-04"].map((day) => Date.parse(`${day}T15:00:00Z`) / 1000);
    const close = symbol === "USDCAD=X" ? [1.4, 1.4] : symbol === "BNS.TO" ? [170, 168] : [121, 120];
    const meta = { regularMarketPrice: close[1], regularMarketTime: timestamp[1], exchangeTimezoneName: "America/New_York" };
    return new Response(JSON.stringify({ chart: { result: [{ meta, timestamp, indicators: { quote: [{ close }] } }] } }));
  });
  const { rows } = readTrades("Trade Date,Settle Date,Description,Action,Quantity,Price,Commission,Net Amount\n04 Mar 2025,06 Mar 2025,BANK OF NOVA SCOTIA,Buy,10,168.00,9.99,-1689.99");
  const { trades } = await buildTrades(rows, new Date("2026-01-05"));
  expect(trades).toMatchObject([{ symbol: "BNS", trade_type: "BUY", quantity: 10, currency: "CAD" }]);
});

it("reads Wealthsimple's monthly statement", () => {
  const { rows } = readTrades(
    'date,transaction,description,amount,balance,currency\n2025-03-01,CONT,Contribution (executed at 2025-03-01),1000,1000,CAD\n2025-03-05,BUY,"XEQT - iShares Core Equity ETF Portfolio: Bought 10.5000 shares (executed at 2025-03-04)",-341.25,658.75,CAD\n2025-04-02,DIV,"XEQT - iShares Core Equity ETF Portfolio: Cash dividend distribution",2.10,660.85,CAD',
  );
  expect(rows).toMatchObject([{ date: "2025-03-04", symbol: "XEQT", trade_type: "BUY", quantity: 10.5, price: 32.5, currency: "CAD" }]);
});

it("sells the shares when a company is bought for cash", () => {
  const { rows } = readTrades("Run Date,Action,Symbol,Quantity,Price ($),Amount ($)\n03/04/2022,YOU BOUGHT ACTIVISION (ATVI) (Cash),ATVI,10,80,-800\n10/13/2023,MERGER MER PAYOUT ACTIVISION (ATVI) (Cash),ATVI,-10,,950");
  expect(rows).toMatchObject([{ trade_type: "BUY" }, { symbol: "ATVI", trade_type: "SELL", quantity: 10, price: 95 }]);
});

it("reads shares moved between brokers from Interactive Brokers' own table", () => {
  const { rows } = readTrades(
    'Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price\nTrades,Data,Order,Stocks,USD,NVDA,"2025-06-12, 10:01:02",10,144.1\nTransfers,Header,Asset Category,Currency,Symbol,Date,Type,Direction,Xfer Company,Xfer Account,Qty,Xfer Price,Market Value\nTransfers,Data,Stocks,USD,KO,2025-02-03,ACATS,In,--,1,25,--,1500\nTransfers,Data,Total,,,,,,,,,,1500',
  );
  expect(rows).toMatchObject([{ symbol: "NVDA" }, { symbol: "KO", trade_type: "BUY", quantity: 25, isTransfer: true, date: "2025-02-03" }]);
});

it("doesn't call a cash sweep unreadable", () => {
  expect(readTrades("Date,Action,Symbol,Quantity\n2025-03-04,Sweep in,VMFXX,500\n2025-03-04,Buy,KO,3").unread).toEqual([]);
});

it("joins shares bought on another exchange to the ones already here", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const symbol = decodeURIComponent(String(url).split("/chart/")[1].split("?")[0]);
    const timestamp = ["2025-01-06", "2025-03-04"].map((day) => Date.parse(`${day}T15:00:00Z`) / 1000);
    const close = symbol === "USDCAD=X" ? [1.4, 1.4] : symbol === "SHOP.TO" ? [140, 140] : [100, 100];
    const meta = { regularMarketPrice: close[1], regularMarketTime: timestamp[1], exchangeTimezoneName: "America/New_York", longName: "Shopify Inc." };
    return new Response(JSON.stringify({ chart: { result: [{ meta, timestamp, indicators: { quote: [{ close }] } }] } }));
  });
  const row = { date: "2025-03-04", symbol: "SHOP", trade_type: "SELL" as const, quantity: 5, price: 100, currency: "USD" as const };
  const alone = (await buildTrades([row], new Date("2026-01-05"))).trades[0].symbol;
  const [here] = (await buildTrades([{ ...row, trade_type: "BUY", price: 140, currency: "CAD" }], new Date("2026-01-05"))).trades;
  expect(here.symbol).not.toBe(alone);
  expect((await buildTrades([row], new Date("2026-01-05"), [here.symbol])).trades[0].symbol).toBe(here.symbol);
});
