import type { Page } from "@playwright/test";
import { expect, openApp, test } from "./market";

const USER = { id: "11111111-1111-1111-1111-111111111111", email: "test@example.com", user_metadata: { username: "tester" }, aud: "authenticated", app_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

/** Stands in for the database, including the trigger that settles each trade. */
async function signIn(page: Page, { rejects = "" } = {}) {
  const db = {
    cash: 100_000 - 20 * 150,
    watchlists: ["RY", "KO"],
    transactions: [{ id: "a", user_id: USER.id, created_at: "2026-11-02T16:00:00Z", symbol: "RY", trade_type: "BUY", quantity: 20, price: "150.00" }] as Record<string, unknown>[],
    positions: [{ symbol: "RY", quantity: 20, average_cost: "150.00" }],
  };
  await page.addInitScript(
    ([user, expires]) => location.protocol === "http:" && localStorage.setItem("sb-localhost-auth-token", JSON.stringify({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: expires, user })),
    [USER, Math.floor(Date.parse("2026-12-23T21:30:00Z") / 1000)] as const,
  );
  await openApp(page, "about:blank");
  await page.route("http://localhost:1/**", async (route) => {
    const request = route.request();
    const table = new URL(request.url()).pathname.split("/").pop()!;
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (request.method() === "POST" && table === "transactions") {
      if (rejects) return route.fulfill({ status: 400, headers: cors, json: { message: rejects } });
      const order = request.postDataJSON();
      db.transactions.push({ ...order, id: "b", created_at: "2026-12-22T20:00:00Z" });
      db.positions.push({ symbol: order.symbol, quantity: order.quantity, average_cost: order.price });
      db.cash -= order.quantity * order.price;
      return route.fulfill({ status: 201, headers: cors });
    }
    if (request.method() === "POST" && table === "watchlists") {
      db.watchlists.push(...[request.postDataJSON()].flat().map((row: { symbol: string }) => row.symbol));
      return route.fulfill({ status: 201, headers: cors });
    }
    const json = { profiles: { cash_balance: db.cash }, positions: db.positions, transactions: db.transactions, watchlists: db.watchlists.map((symbol) => ({ symbol })), user: USER }[table];
    return route.fulfill({ headers: cors, json: json ?? [] });
  });
  await page.goto("/");
  return db;
}

test("a signed-in visitor sees their own account, not the sample", async ({ page }) => {
  const db = await signIn(page);
  const holdings = page.getByRole("region", { name: "Holdings" });
  await expect(holdings.getByRole("row", { name: /RY/ })).toContainText("20 shares");
  await expect(holdings.getByRole("row", { name: /Cash/ })).toContainText("$97,000.00");
  await expect(page.getByText("This is a sample portfolio")).toHaveCount(0);
  await expect(page.getByRole("complementary").getByRole("button", { name: /^KO/ })).toBeVisible();
  // The starter list never leaks into a saved one
  expect(db.watchlists).toEqual(["RY", "KO"]);
});

test("a signed-in trade is stored and shown", async ({ page }) => {
  const db = await signIn(page);
  await page.getByRole("complementary").getByRole("button", { name: /^KO/ }).click();
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Shares").fill("10");
  await page.getByRole("dialog").getByRole("button", { name: "Buy 10 KO" }).click();
  await expect(page.getByText("Bought 10 shares of KO.")).toBeVisible();
  // $101 at 1.40
  expect(db.transactions[1]).toMatchObject({ symbol: "KO", trade_type: "BUY", quantity: 10, price: 141.4 });
  await page.getByRole("button", { name: /^Portfolio/ }).click();
  await expect(page.getByRole("row", { name: /Cash/ })).toContainText("$95,586.00");
});

test("a trade the database refuses says why and changes nothing", async ({ page }) => {
  const db = await signIn(page, { rejects: "Insufficient funds" });
  await page.getByRole("complementary").getByRole("button", { name: /^KO/ }).click();
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Buy 1 KO" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("Insufficient funds");
  expect(db.transactions).toHaveLength(1);
});

test("a signed-in visitor can still use the portfolio kept in the browser", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "This browser" }).click();
  await expect(page.getByText("This is a sample portfolio")).toBeVisible();
  await expect(page.getByRole("button", { name: "Import my trades" })).toBeVisible();
  await page.getByRole("button", { name: "Your account" }).click();
  await expect(page.getByRole("row", { name: /Cash/ })).toContainText("$97,000.00");
});
