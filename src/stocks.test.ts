import { describe, expect, it } from "vitest";
import { getStockExpectedCurrency } from "./stocks";

describe("getStockExpectedCurrency", () => {
  it("prefers an explicit currency", () => {
    expect(getStockExpectedCurrency("XEQT", undefined, "USD")).toBe("USD");
  });

  it("detects Toronto listings by suffix, known symbol, or sector", () => {
    expect(getStockExpectedCurrency("ABC.TO")).toBe("CAD");
    expect(getStockExpectedCurrency("ry")).toBe("CAD");
    expect(getStockExpectedCurrency("ZZZ", "Canadian Banks")).toBe("CAD");
  });

  it("is US dollars otherwise, and for a US stock that shares a Toronto symbol", () => {
    expect(getStockExpectedCurrency("AAPL")).toBe("USD");
    expect(getStockExpectedCurrency("T.US")).toBe("USD");
  });
});
