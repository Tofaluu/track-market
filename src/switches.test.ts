import { expect, it } from "vitest";
import type { Trade } from "./ledger";
import { switchesOf } from "./switches";

const trade = (day: string, symbol: string, trade_type: "BUY" | "SELL", quantity: number, price: number): Trade => ({ id: `${day}${symbol}`, created_at: `${day}T20:00:00.000Z`, symbol, trade_type, quantity, price });
const gains: Record<string, number> = { OLD: 5, NEW: 20, LATE: 100 };
const gainOf = ({ symbol }: Trade) => gains[symbol];

it("compares what the money bought with what was sold", () => {
  const trades = [trade("2026-01-05", "OLD", "BUY", 10, 80), trade("2026-02-02", "OLD", "SELL", 10, 100), trade("2026-02-06", "NEW", "BUY", 5, 200), trade("2026-06-01", "LATE", "BUY", 1, 50)];
  // Five NEW made $100, and ten OLD would have made $50
  expect(switchesOf(trades, gainOf).get("2026-02-02OLD")).toEqual({ into: ["NEW"], spent: 1000, gained: 50 });
});

it("counts each dollar once, and only the part that was spent", () => {
  const trades = [trade("2026-02-02", "OLD", "SELL", 10, 100), trade("2026-02-03", "OLD", "SELL", 10, 100), trade("2026-02-06", "NEW", "BUY", 6, 200)];
  const found = switchesOf(trades.map((one, i) => ({ ...one, id: String(i) })), gainOf);
  expect(found.get("0")).toMatchObject({ spent: 1000, gained: 50 });
  // $200 left: one NEW made $20, two OLD would have made $10
  expect(found.get("1")).toMatchObject({ spent: 200, gained: 10 });
});
