import type { Locator } from "@playwright/test";
import { expect, openApp, test } from "./market";

const dollars = (text: string) => Number(text.replace("−", "-").replace(/[^\d.-]/g, ""));
const partsIn = async (section: Locator) => (await section.locator("dl dd:last-child").allInnerTexts()).map(dollars);

test("a first visit explains the sample portfolio without signing in", async ({ page }) => {
  await openApp(page);
  await expect(page.getByText("This is a sample portfolio")).toBeVisible();
  const why = page.getByRole("region", { name: "Why it moved" });
  await expect(why).toContainText(/Down \$[\d,.]+ \([\d.]+%\) today, mostly your companies themselves/);

  // The parts add up to the headline, to within the cent each one is rounded to
  const headline = dollars((await why.innerText()).match(/Down (\$[\d,.]+)/)![1]);
  const parts = await partsIn(why);
  expect(Math.abs(parts.reduce((sum, part) => sum + part, 0) + headline)).toBeLessThan(0.03);

  const unusual = page.getByRole("region", { name: "Not just the market" });
  await expect(unusual).toContainText("NVIDIA");
  await expect(unusual.getByRole("link", { name: "Nvidia sinks after warning on sales" })).toHaveAttribute("href", "https://example.com/story");
});

test("someone can start their own portfolio, buy, sell and come back to it", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Start my own" }).click();
  await expect(page.getByRole("heading", { name: "You have $100,000 to practise with" })).toBeVisible();

  await page.getByRole("button", { name: /^NVDA/ }).click();
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Shares").fill("9999");
  await expect(dialog.getByRole("alert")).toContainText("more than your cash covers");
  await dialog.getByLabel("Shares").fill("10");
  await dialog.getByRole("button", { name: "Buy 10 NVDA" }).click();
  await expect(page.getByText("Bought 10 shares of NVDA.")).toBeVisible();

  // $120 at 1.40 is $168 CAD a share
  await page.getByRole("button", { name: /^Portfolio/ }).click();
  const holdings = page.getByRole("region", { name: "Holdings" });
  await expect(holdings.getByRole("row", { name: /NVDA/ })).toContainText("$1,680.00");
  await expect(holdings.getByRole("row", { name: /Cash/ })).toContainText("$98,320.00");

  await page.reload();
  await expect(holdings.getByRole("row", { name: /NVDA/ })).toContainText("10 shares");

  await page.getByRole("button", { name: /^NVDA/ }).first().click();
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  await dialog.getByRole("button", { name: "Sell", exact: true }).click();
  await dialog.getByRole("button", { name: "Max (10)" }).click();
  await dialog.getByRole("button", { name: "Sell 10 NVDA" }).click();
  await page.getByRole("button", { name: /^Portfolio/ }).click();
  await expect(holdings.getByRole("row", { name: /Cash/ })).toContainText("$100,000.00");
});

test("any listed company can be found, added, removed and brought back", async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole("region", { name: "Holdings" })).toBeVisible();
  await page.keyboard.press("/");
  await page.keyboard.type("toyota");
  await page.getByRole("button", { name: /Toyota Motor/ }).click();
  await expect(page.getByRole("heading", { name: "Toyota Motor Corporation" })).toBeVisible();
  await expect(page).toHaveURL(/#\/TM$/);
  await page.getByRole("button", { name: "Remove TM from watchlist" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { name: "Toyota Motor Corporation" })).toBeVisible();

  await page.getByRole("searchbox").fill("zzzqqq");
  await expect(page.getByText("No US or Canadian stock matches “zzzqqq”.")).toBeVisible();
});

test("dragging across the chart explains just that stretch", async ({ page }) => {
  await openApp(page, "/#/NVDA");
  const why = page.getByRole("region", { name: "Why it moved" });
  await expect(why).toContainText("Down 20.0% today, mostly NVIDIA itself. NVIDIA’s own part is far bigger than usual");
  await page.getByRole("button", { name: "6M", exact: true }).click();
  await expect(why).toContainText("over the past 6 months");

  const chart = page.getByRole("group", { name: /price chart/ });
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 100, { steps: 4 });
  await page.mouse.up();
  await expect(why).toContainText(/from \w+ \d+, 2026 to \w+ \d+, 2026/);
  await expect(why.getByRole("link", { name: /Find the news/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to live" }).click();
  await expect(why).toContainText("over the past 6 months");
});

test("the browser's Back button returns to the portfolio", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: /^XOM/ }).first().click();
  await expect(page.getByRole("heading", { name: "ExxonMobil" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Sample portfolio" })).toBeVisible();
});

test("research shows an example until there's a key", async ({ page }) => {
  await openApp(page, "/#/NVDA");
  await page.getByRole("button", { name: "Research" }).click();
  await expect(page.getByRole("heading", { name: "ExxonMobil: how it makes money" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sources" }).getByRole("link")).not.toHaveCount(0);
});

test("says so when prices can't be reached, instead of showing made-up ones", async ({ page }) => {
  await openApp(page, "/", { offline: true });
  await expect(page.getByText("Prices aren’t updating.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your portfolio couldn’t be loaded" })).toBeVisible();
  await expect(page.locator("aside")).not.toContainText("$");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the portfolio, list and stock each fit the screen", async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole("region", { name: "Why it moved" })).toBeVisible();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && !Array.from(document.querySelectorAll("section, table")).some((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0));
    expect(await fits()).toBe(true);
    await page.getByRole("button", { name: "Stocks" }).tap();
    await page.getByRole("button", { name: /^SHOP/ }).tap();
    await expect(page.getByRole("heading", { name: "Shopify" })).toBeVisible();
    expect(await fits()).toBe(true);
    await page.getByRole("button", { name: /go to your portfolio/ }).tap();
    await expect(page.getByRole("region", { name: "Why it moved" })).toBeVisible();
  });
});
