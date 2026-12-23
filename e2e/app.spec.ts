import type { Locator, Page } from "@playwright/test";
import { expect, openApp, test } from "./market";

const dollars = (text: string) => Number(text.replace("−", "-").replace(/[^\d.-]/g, ""));
const partsIn = async (section: Locator) => (await section.locator("dl dd:last-child:not([data-total])").allInnerTexts()).map(dollars);

/** Opens the split into market, sector and company. */
const openSplit = (page: Page) => page.getByText("Was it the market, the sector or the company?").click();

/** Drags across the price chart, from one fraction of its width to another. */
async function drag(page: Page, from: number, to: number) {
  const box = (await page.getByRole("group", { name: /price chart/ }).boundingBox())!;
  await page.mouse.move(box.x + box.width * from, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to, box.y + 100, { steps: 4 });
  await page.mouse.up();
}

test("a first visit explains the sample portfolio without signing in", async ({ page }) => {
  await openApp(page);
  await expect(page.getByText("This is a sample.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^You’re \$[\d,]+ (ahead of|behind) the market\.$/);
  const why = page.getByRole("region", { name: "Why it moved" });

  // The stocks add up to the gap in the headline, to within the dollar each one is rounded to
  const gap = (await page.getByRole("heading", { level: 1 }).innerText()).match(/(\$[\d,]+) (ahead|behind)/)!;
  const gaps = (await why.locator("ul > li").allInnerTexts()).map((text) => dollars(text.match(/[+−]\$[\d,.]+\s*$/)![0]));
  expect(gaps.length).toBeGreaterThan(4);
  expect(Math.abs(gaps.reduce((sum, amount) => sum + amount, 0) - dollars(gap[1]) * (gap[2] === "ahead" ? 1 : -1))).toBeLessThan(5);

  await page.getByRole("button", { name: "Today" }).click();
  await openSplit(page);
  await expect(why).toContainText(/Down \$[\d,.]+ \([\d.]+%\) today, mostly your companies themselves/);

  // The parts add up to the headline, to within the cent each one is rounded to
  const headline = dollars((await why.innerText()).match(/Down (\$[\d,.]+)/)![1]);
  const parts = await partsIn(why);
  expect(Math.abs(parts.reduce((sum, part) => sum + part, 0) + headline)).toBeLessThan(0.03);

  const unusual = page.getByRole("region", { name: "Not just the market" });
  await expect(unusual).toContainText("NVIDIA");
  await expect(unusual.getByRole("link", { name: "Nvidia sinks after warning on sales" })).toHaveAttribute("href", "https://example.com/story");
});

test("without a key, saved answers show what asking is like", async ({ page }) => {
  await openApp(page);
  const ask = page.getByRole("region", { name: "Ask about your portfolio" });
  await ask.getByRole("button", { name: "What am I betting on?" }).click();
  await expect(ask.getByRole("article")).toContainText("A real answer from Gemini, saved");
  await ask.getByLabel("Ask about your portfolio").fill("Why am I behind?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Gemini key" })).toBeVisible();
});

test("a question about the portfolio goes out with its exact figures", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => localStorage.setItem("marketpulse_gemini_api_key", "made-up-key"));
  await page.reload();
  let prompt = "";
  await page.route("https://generativelanguage.googleapis.com/**", (route) => {
    prompt = route.request().postDataJSON().contents[0].parts[0].text;
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: "Mostly NVIDIA." }] } }] } });
  });
  const ask = page.getByRole("region", { name: "Ask about your portfolio" });
  await ask.getByLabel("Ask about your portfolio").fill("Why am I behind?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(ask.getByRole("article")).toContainText("Mostly NVIDIA.");
  const headline = (await page.getByRole("heading", { level: 1 }).innerText()).match(/\$[\d,]+/)![0];
  expect(prompt).toContain("They ask: Why am I behind?");
  expect(prompt).toMatch(new RegExp(`so the account is [+−]\\${headline}`));
  expect(prompt).toContain("Do not recommend buying, selling or holding");
});

test("someone can start their own portfolio, buy, sell and come back to it", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Start empty" }).click();
  await expect(page.getByRole("heading", { name: "See what your picks are really doing" })).toBeVisible();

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
  await expect(why).toContainText("Down 20.0% today, mostly NVIDIA itself.NVIDIA’s own part is far bigger than usual");
  await page.getByRole("button", { name: "6M", exact: true }).click();
  await expect(why).toContainText("over the past 6 months");

  await drag(page, 0.3, 0.5);
  await expect(why).toContainText(/from \w+\s\d+, 2026 to \w+\s\d+, 2026/);
  await expect(why.getByRole("link", { name: /Find the news/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to live" }).click();
  await expect(why).toContainText("over the past 6 months");
});

test("the browser's Back button returns to the portfolio", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: /^XOM/ }).first().click();
  await expect(page.getByRole("heading", { name: "ExxonMobil", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: /the market/ })).toBeVisible();
});

test("switching stock with a stretch selected starts clean", async ({ page }) => {
  await openApp(page, "/#/NVDA");
  await page.getByRole("button", { name: "6M", exact: true }).click();
  const why = page.getByRole("region", { name: "Why it moved" });
  await expect(why).toContainText("over the past 6 months");
  await drag(page, 0.3, 0.5);
  await expect(why).toContainText(/from \w+\s\d+, 2026 to/);
  await page.getByRole("button", { name: /^AAPL/ }).click();
  await expect(page.getByRole("heading", { name: "Apple", exact: true })).toBeVisible();
  await expect(why).toContainText("over the past 6 months");
  await expect(why).toContainText("Apple itself");
  await expect(page.getByRole("button", { name: "Back to live" })).toHaveCount(0);
});

test("a copied link opens on the same explanation", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page, "/#/NVDA");
  await page.getByRole("button", { name: "6M", exact: true }).click();
  const headline = page.getByRole("region", { name: "Why it moved" }).locator("p").first();
  await expect(headline).toContainText("over the past 6 months");
  await drag(page, 0.3, 0.5);
  await expect(headline).toContainText("from");
  const said = await headline.innerText();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/#\/NVDA\/2026-\d\d-\d\d\/2026-\d\d-\d\d$/);
  await page.goto("about:blank");
  await page.goto(link);
  await expect(headline).toHaveText(said);
});

test("a broker's file becomes a portfolio, and the sample can be brought back", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Import my trades" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Trades as CSV").fill("Date,Symbol,Action,Quantity,Price,Currency\n2026-03-04,NVDA,Buy,10,100,USD\n2026-09-02,KO,Buy,2.5,80,USD\n2026-09-03,KO,Dividend,,,USD\n2026-10-01,XYZ,Sell,5,,USD");
  await dialog.getByRole("button", { name: "Read trades" }).click();
  await expect(dialog).toContainText("2 trades in 2 stocks. Check the 2 marked below first.");
  await expect(dialog).toContainText("XYZ (sold more than the file shows being bought)");
  await expect(dialog.getByRole("row", { name: /NVDA/ })).toContainText(/closed at [\d.]+ USD that day/);
  // Too far off to trust until someone says so
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await dialog.getByRole("row", { name: /NVDA/ }).getByRole("checkbox").check();
  await dialog.getByRole("row", { name: /KO/ }).getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Import", exact: true }).click();

  const holdings = page.getByRole("region", { name: "Holdings" });
  await expect(holdings.getByRole("row", { name: /NVDA/ })).toContainText("$1,680.00");
  await expect(holdings.getByRole("row", { name: /KO/ })).toContainText("2.5 shares");
  await expect(holdings.getByRole("row", { name: /Cash/ })).toContainText("$1.76"); // Coca-Cola's dividend on 2.5 shares
  await page.getByRole("button", { name: "Skill or luck?" }).click();
  await expect(page.getByText(/Chance alone would move them that far/)).toBeVisible();
  await page.getByRole("button", { name: "Holdings", exact: true }).click();

  // Counting in US dollars gives back the exact price in the file, not one converted twice
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect(holdings.getByRole("row", { name: /NVDA/ })).toContainText("+20.0%");
  await page.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(page.getByText("Bought 10 NVIDIA at $100.00")).toBeVisible();

  await page.getByRole("button", { name: "Remove this KO trade" }).click();
  await page.getByRole("button", { name: "Holdings", exact: true }).click();
  await expect(holdings.getByRole("row", { name: /NVDA/ })).toBeVisible();
  await expect(holdings.getByRole("row", { name: /KO/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Show the sample" }).click();
  await expect(page.getByText("This is a sample.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(page.getByText("Bought 10 NVIDIA at $100.00")).toBeVisible();
});

test("a portfolio of index funds alone works", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Import my trades" }).click();
  await page.getByLabel("Trades as CSV").fill("Date,Symbol,Action,Quantity,Currency\n2026-03-04,SPY,Buy,10,USD\n2026-03-04,VOO,Buy,10,USD");
  await page.getByRole("button", { name: "Read trades" }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("button", { name: "What moves it" }).click();
  await expect(page.getByRole("region", { name: "What moves it" })).toContainText("100% of the daily swings in what you own come from the market.");
});

test("a purchase can be dated in the past, at that day's price", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Start empty" }).click();
  await page.getByRole("button", { name: /^MSFT/ }).click();
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Date").fill("2026-06-10");
  await expect(dialog).toContainText("The price is that day’s close.");
  await dialog.getByRole("button", { name: "Buy 1 MSFT" }).click();
  await page.getByRole("button", { name: /^Portfolio/ }).click();
  await expect(page.getByRole("region", { name: "Why it moved" })).toContainText("since Jun 10");
  // Anyone can pick a winner afterwards, so there's no verdict, and its file says so too
  await page.getByRole("button", { name: "Skill or luck?" }).click();
  await expect(page.getByRole("region", { name: "Skill or luck?" })).toContainText("picked in hindsight");
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save trades as CSV" }).click();
  expect(await (await import("node:fs/promises")).readFile(await (await saved).path(), "utf8")).toMatch(/,Entered later\n2026-06-10,MSFT,Buy,1,.*,yes$/);
});

test("Gemini is asked only about the days on screen, and its links are checked", async ({ page }) => {
  await openApp(page, "/#/NVDA");
  const ask = page.getByRole("region", { name: "Ask about NVIDIA" });
  await ask.getByLabel("Ask about NVIDIA").fill("What happened?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Gemini key" })).toBeVisible();
  await page.getByLabel("Gemini API key").fill("made-up-key");
  await page.getByRole("button", { name: "Save" }).click();
  let prompt = "";
  await page.route("https://generativelanguage.googleapis.com/**", (route) => {
    prompt = route.request().postDataJSON().contents[0].parts[0].text;
    const text = "A warning on sales. [bad](javascript:alert(1)) <img src=x onerror=alert(1)>";
    const grounding = { groundingChunks: [{ web: { uri: "https://example.com/a", title: "example.com" } }], groundingSupports: [{ segment: { endIndex: 19 }, groundingChunkIndices: [0] }] };
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text }] }, groundingMetadata: grounding }] } });
  });
  await ask.getByRole("button", { name: "What happened?" }).click();
  await expect(ask).toContainText("A warning on sales.");
  await expect(ask.getByRole("link", { name: "1", exact: true })).toHaveAttribute("href", "https://example.com/a");
  await expect(ask.locator("a[href^=javascript], img")).toHaveCount(0);
  expect(prompt).toContain("From the close on 2026-12-21 to the close on 2026-12-22, NVIDIA's stock moved −20.0%");
});

test("says so when prices can't be reached, instead of showing made-up ones", async ({ page }) => {
  await openApp(page, "/", { offline: true });
  await expect(page.getByText("Prices aren’t updating.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your portfolio couldn’t be loaded" })).toBeVisible();
  await expect(page.locator("aside")).not.toContainText("$");
});

test.describe("in the United States", () => {
  test.use({ timezoneId: "America/New_York" });

  test("the account is counted in US dollars", async ({ page }) => {
    await openApp(page);
    await expect(page.getByText(/The market here is VT/)).toBeVisible();
    await page.getByRole("button", { name: "Start empty" }).click();
    await page.getByRole("button", { name: /^NVDA/ }).click();
    await page.getByRole("button", { name: "Trade", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Buy 1 NVDA" }).click();
    await page.getByRole("button", { name: /^Portfolio/ }).click();
    const holdings = page.getByRole("region", { name: "Holdings" });
    await expect(holdings.getByRole("row", { name: /NVDA/ })).toContainText("$120.00");
    await expect(holdings.getByRole("row", { name: /Cash/ })).toContainText("$99,880.00");
  });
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
    await expect(page.getByRole("heading", { name: "Shopify", exact: true })).toBeVisible();
    expect(await fits()).toBe(true);
    await page.getByRole("button", { name: /go to your portfolio/ }).tap();
    await expect(page.getByRole("region", { name: "Why it moved" })).toBeVisible();
  });
});

test("a portfolio can be shared as percentages alone", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
  await page.getByRole("button", { name: "Share without amounts" }).click();
  await expect(page.getByText("Link copied.")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/#\/shared\//);
  expect(link).not.toMatch(/NVDA|\$/);

  await page.goto(link);
  await expect(page.getByText("A sample portfolio")).toBeVisible();
  await expect(page.getByText(/^(Up|Down) [\d.]+% from .* 2026, /)).toBeVisible();
  await page.getByRole("button", { name: "See your own" }).click();
  await expect(page.getByRole("region", { name: "Holdings" })).toBeVisible();
  expect(page.url()).not.toContain("shared");
});

test("dragging across the portfolio's chart explains that stretch", async ({ page }) => {
  await openApp(page);
  const why = page.getByRole("region", { name: "Why it moved" });
  await expect(why).toContainText("since Jun 23");
  const chart = page.getByRole("group", { name: /Account value over time/ });
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + 80, { steps: 5 });
  await page.mouse.up();
  await expect(why.getByRole("heading", { level: 1 })).toHaveText(/^You were .* the market from \w+\s\d+ to \w+\s\d+\.$/);
  await openSplit(page);
  await expect(why).toContainText(/(Up|Down) \$[\d,.]+ \([\d.]+%\) from \w+\s\d+ to \w+\s\d+/);
  const said = await why.getByText(/^(Up|Down) /).innerText();
  const parts = await partsIn(why);
  expect(Math.abs(Math.abs(parts.reduce((sum, part) => sum + part, 0)) - dollars(said.match(/\$[\d,.]+/)![0]))).toBeLessThan(0.6);

  await page.getByRole("button", { name: "Back to the whole period" }).click();
  await expect(why).toContainText("since Jun 23");
  await chart.focus();
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(why).toContainText(/from \w+\s\d+ to Dec\s22/);
});

test("dividends count, and trades can be saved to a file", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await page.getByRole("button", { name: "Import my trades" }).click();
  await page.getByLabel("Trades as CSV").fill("Date,Symbol,Action,Quantity,Price,Currency\n2026-10-01,KO,Buy,100,95,USD");
  await page.getByRole("button", { name: "Read trades" }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  // 100 shares went from $95 to $101 and paid 50 cents each
  await openSplit(page);
  await expect(page.getByText(/^Up \$650\.00 \(6\.8%\)/)).toBeVisible();
  await expect(page.getByText(/Includes \$50\.00 in dividends/)).toBeVisible();
  await expect(page.getByRole("row", { name: /Cash/ })).toContainText("$50.00");

  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save trades as CSV" }).click()]);
  const stream = await file.createReadStream();
  let text = "";
  for await (const chunk of stream) text += chunk;
  expect(text).toBe("Date,Symbol,Action,Quantity,Price,Currency\n2026-10-01,KO,Buy,100,95,USD");
});

test("a portfolio can be put among a thousand blind picks", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Skill or luck?" }).click();
  const pickers = page.getByRole("region", { name: "Skill or luck?" });
  await pickers.scrollIntoViewIfNeeded();
  await expect(pickers).toContainText(/Your companies did better than [\d,]+ of 1,000/);
  await expect(pickers.locator("circle")).toHaveCount(1000);
});

test("the reason for a purchase is kept and followed up", async ({ page }) => {
  await openApp(page, "/#/XOM");
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Shares").fill("5");
  await dialog.getByLabel("Why this company?").fill("Oil is coming back.");
  await dialog.getByRole("button", { name: "Buy 5 XOM" }).click();
  await page.getByRole("button", { name: /^Portfolio/ }).click();
  await page.getByRole("button", { name: "Trades", exact: true }).click();
  await expect(page.getByText("“Oil is coming back.”")).toBeVisible();
  await expect(page.getByText(/“Everyone building AI.*(Right so far|Wrong so far|No answer yet): NVIDIA/)).toBeVisible();
});

test("opening a link leaves the watchlist alone until asked", async ({ page }) => {
  await openApp(page, "/#/BA");
  const list = page.getByRole("complementary");
  await expect(page.getByRole("heading", { name: "Boeing", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Why it moved" })).toContainText("Boeing itself");
  await expect(list.getByRole("button", { name: /^BA/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByRole("button", { name: /^BA/ })).toBeVisible();
});

test("a dialog taller than the screen scrolls to its buttons", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 553 });
  await openApp(page, "/#/NVDA");
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Buy \d/ }).click();
  await expect(page.getByText(/^Bought/)).toBeVisible();
});

test("showing the account in the other currency only converts it", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Import my trades" }).click();
  await page.getByLabel("Trades as CSV").fill("Date,Symbol,Action,Quantity,Currency\n2026-03-04,KO,Buy,100,USD\n2026-09-02,KO,Sell,60,USD\n2026-10-01,RY,Buy,3,CAD");
  await page.getByRole("button", { name: "Read trades" }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const worth = async () => Number((await page.getByRole("complementary").getByRole("button", { name: /^Portfolio/ }).innerText()).match(/\$([\d,.]+)/)![1].replace(/,/g, ""));
  await page.getByRole("button", { name: "CAD", exact: true }).click();
  await expect(page.getByRole("row", { name: /KO/ })).toBeVisible();
  const cad = await worth();
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await expect.poll(async () => Math.abs((await worth()) - cad / 1.4)).toBeLessThan(0.02);
});

test("a company that was bought out keeps the profit the file shows", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "USD", exact: true }).click();
  await page.getByRole("button", { name: "Import my trades" }).click();
  await page.getByLabel("Trades as CSV").fill("Date,Symbol,Action,Quantity,Price,Currency\n2026-03-04,VMW,Buy,10,118,USD\n2026-09-02,VMW,Sell,10,150,USD\n2026-10-01,KO,Buy,1,95,USD");
  await page.route(/\/chart\/VMW/, (route) => route.fulfill({ status: 404, json: { chart: { result: null } } }));
  await page.getByRole("button", { name: "Read trades" }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const row = page.getByRole("row", { name: /VMW/ });
  await expect(row).toContainText("Not listed any more");
  await expect(row).toContainText("+$320.00");
});

test("a request that fails during an import doesn't make a company disappear", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Import my trades" }).click();
  await page.getByLabel("Trades as CSV").fill("Date,Symbol,Action,Quantity,Price,Currency\n2026-03-04,PEP,Buy,10,118,USD\n2026-09-02,PEP,Sell,10,150,USD\n2026-10-01,KO,Buy,1,95,USD");
  await page.route(/\/chart\/PEP/, (route) => route.fulfill({ status: 429, body: "Too Many Requests" }));
  await page.getByRole("button", { name: "Read trades" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("PEP (Yahoo Finance didn’t answer");
  await expect(dialog).not.toContainText("Not listed any more");
});

test("shares imported with today's date can be sold today", async ({ page }) => {
  await openApp(page);
  await page.clock.setFixedTime(new Date("2026-12-22T16:00:00Z"));
  await page.getByRole("button", { name: "Import my trades" }).click();
  await page.getByLabel("Trades as CSV").fill("Date,Symbol,Action,Quantity,Currency\n2026-12-22,NVDA,Buy,10,USD");
  await page.getByRole("button", { name: "Read trades" }).click();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.goto("/#/NVDA");
  await page.getByRole("button", { name: "Trade", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sell", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Sell 1 / }).click();
  await expect(page.getByText(/^Sold/).first()).toBeVisible();
});

test("all of a stock's history shows its price without a made-up explanation", async ({ page }) => {
  await openApp(page, "/#/NVDA");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.getByText("all its history", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Why it moved" })).not.toContainText(/(Up|Down) [\d.]+%/);
});
