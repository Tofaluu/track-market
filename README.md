# TrackMarket

[![Deploy](https://github.com/Tofaluu/track-market/actions/workflows/deploy.yml/badge.svg)](https://github.com/Tofaluu/track-market/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Was it your stock, or the whole market?** TrackMarket splits every gain and loss into the part the market explains, the part the sector explains, and the part that was the company itself.

**[Try it →](https://trackmarket.dev)** It opens on a sample portfolio with live prices. No account needed.

![A portfolio's change for the day, split into the market, sectors, the companies themselves and the US dollar](docs/screenshot-portfolio.png)

## The bug that shaped it

NVIDIA went up about 21-fold between 2018 and 2026, far ahead of other chip stocks. An early version said the company had *lost* its owner $26,000. Every day was right and the days added up, but adding dollars let one bad month on a large balance outweigh years of gains on a small one. Now each batch of shares has its growth split on a log scale first (Carino linking, as fund reports do), and only then turned into money. [The full story](docs/attribution.md) covers this and the limits that remain.

## What it does

- **Explains your portfolio.** Each day, month or since you started: how much was the market, your sectors, your companies, and the US dollar. The parts add up to the change in your account, to the cent, dividends included. Drag across the chart to explain any stretch of it. A dashed line shows the same money left in one world index fund.
- **Explains any stretch of a chart.** Drag across a drop and see what caused it. The blue line is the market and sector alone, the shaded gap is what the company did itself, and circles mark its unusual days.
- **Points to the news only when there is some to find.** When a company moves far more than it usually does on its own, its recent headlines appear beside it.
- **Tells skill from luck.** Your picks added $2,000 beyond their markets and sectors. Chance alone would do that 76% of the time, and it says so, along with how many more years it would take to tell. It holds up even if you check every day.
- **Says what your decisions cost.** The gap to one world index fund, split into what your picks did and what selling and holding cash did.
- **Puts you among 1,000 people who picked blindly.** Each one put the same money in the same sectors on the same days, but drew the companies at random. One dot each, and a line where you landed.
- **Warns you before you double up.** Before you buy, it says how much the stock moves with what you already own, and what it would do to your biggest bet.
- **Shows what you're really betting on.** Six stocks can still be one bet. It works out how much of your daily swings come from the market, each sector and each company, and what a 10% market drop would usually do to you.
- **Says what it would take.** Before you buy, it shows how far that company would have to beat its sector in a year before luck stopped being a fair explanation. Trades entered long after the fact are never judged.
- **Follows up on every trade.** What each stock did after you bought or sold it, and how much of that was the company. Write down why you're buying, and it tells you later whether the company proved you right or the market just carried it.
- **Works on your real trades.** Import the CSV your broker exports, in US or Canadian dollars. Splits, spin-offs and dividends are handled, and every price is checked against what the stock really traded at that day, which also tells AT&T from Telus. Money goes in on the days your trades needed it. Files from several brokers can be added together. The file stays in your browser. Or practise with $100,000, buying today or on any past date.
- **Links to an explanation.** Copy a link to any stretch of a chart, and it opens on the same days with the same split.
- **Shares a portfolio without giving it away.** The link holds percentages only: no amounts, no stock names, and nothing is stored on a server.
- **Asks one good question.** With your own free Gemini key, ask what happened over the days on screen. The prompt contains the exact split, so the answer explains only the company's own part, with links to its sources.

![NVIDIA over six months with a stretch selected and split into the US market, chip stocks and NVIDIA itself](docs/screenshot-chart.png)

## Does the split hold up?

Each day is judged only by the 250 trading days before it. Over 76 companies and 28,966 days:

| Method | Daily movement explained (middle company) |
|---|---|
| Subtract the index from the stock | 11.5% |
| Market part | 12.9% |
| **Market and sector parts** | **44.2%** |

Big companies are part of their own sector fund, which flatters that last number. Comparing each company only with *other* companies in its sector gives 31% instead of 43%: still more than twice what the market explains alone. It does poorly for companies that go their own way (GameStop 1%).

The luck figure is checked by picking stocks blindly, thousands of times. Results it calls rarer than 1 in 20 came up 4% to 6% of the time, as they should. For six stocks from a single sector it was as high as 9%, so it's a little too quick to see skill there.

A figure like that still fools anyone who keeps looking: someone picking blindly and checking daily would see it dip under 5% at some point in a year 30% to 46% of the time. So the verdict uses a stricter bound that holds for every day at once, and wrongly called luck skill (or the lack of it) for 0.5% to 2.5% of them. [docs/attribution.md](docs/attribution.md) covers the method and what it can't tell you, and `npx vite-node scripts/check-attribution.ts` reruns the check on current prices.

## How it works

```mermaid
flowchart LR
    Yahoo["Yahoo Finance"] --> Proxy["Cloudflare Worker<br/>adds CORS headers"]
    Proxy -- "daily closes: stock, market, sector, USD/CAD" --> Split["attribution.ts<br/>splits each day"]
    CSV["Broker's CSV"] -- "importTrades.ts" --> Trades
    Trades["Trades<br/>browser, or Supabase when signed in"] --> Move["portfolioMove.ts<br/>splits each dollar"]
    Split --> Move
    Split --> Chart["Stock chart"]
    Move --> Portfolio["Portfolio screen"]
    Split -- "the exact split" --> Gemini["Gemini + Google Search"]
```

- **The split is arithmetic, not AI.** [`attribution.ts`](src/attribution.ts) fits the stock to its market, then what's left to its sector's own movement. [`portfolioMove.ts`](src/portfolioMove.ts) turns that into dollars, adding exchange rates and trades made partway through a day. Both are pure functions, tested on made-up stocks whose true parts are known.
- **The parts must add up.** A test buys and sells two stocks in two currencies over 300 days and checks that the parts equal the account's gain to the cent.
- **The market calendar is worked out, not looked up.** [`marketHours.ts`](src/marketHours.ts) covers New York holidays and early closes, tested against the exchange's published 2026 and 2027 calendars.
- **No made-up numbers.** Rows show a placeholder until a real price arrives, and a portfolio missing one price shows an error rather than a wrong total. Yahoo leaves the newest day out of its daily history until the next morning, so it's filled in from the live quote.
- **No server of my own.** It's a static site. A signed-in portfolio is one row that only its owner can read or change ([`supabase/portfolios.sql`](supabase/portfolios.sql)), with a version number so a stale tab can't overwrite a newer one. Where that table hasn't been added yet, accounts fall back to the first design: a table of trades settled by a Postgres trigger. The trigger and the proxy live in their own dashboards and aren't in this repo yet.

Built with Preact, Signals, TypeScript, Vite and Tailwind CSS. The charts are hand-written SVG. [`DESIGN.md`](DESIGN.md) has the visual rules.

## Run it

Needs Node.js 22 or newer.

```bash
git clone https://github.com/Tofaluu/track-market.git
cd track-market
npm install
npm run dev
```

Everything except signing in works straight away. For accounts, copy `.env.local.example` to `.env.local` and add a Supabase URL and publishable key, then run [`supabase/portfolios.sql`](supabase/portfolios.sql) in its SQL editor.

```bash
npm test           # the split, ledger, calendar, and recorded Yahoo replies
npm run test:e2e   # the app in a real browser, against a made-up market
```

| Key | Action |
|---|---|
| `/` | Search |
| `J` / `K` | Next / previous stock |
| Arrow keys on a chart | Read each point; `Enter` selects it, `Shift+Enter` extends to it |

Prices come from Yahoo Finance's unofficial API. Paper money only, and not financial advice.

## License

[MIT](LICENSE)
