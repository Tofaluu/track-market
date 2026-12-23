# TrackMarket

[![Deploy](https://github.com/Tofaluu/track-market/actions/workflows/deploy.yml/badge.svg)](https://github.com/Tofaluu/track-market/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Was it your stock, or the whole market?** TrackMarket splits every gain and loss into the part the market explains, the part the sector explains, and the part that was the company itself.

**[Try it →](https://trackmarket.dev)** It opens on a sample portfolio with live prices. No account needed.

![A portfolio's change for the day, split into the market, sectors, the companies themselves and the US dollar](docs/screenshot-portfolio.png)

## What it does

- **Explains your portfolio.** Each day, month or since you started: how much was the market, your sectors, your companies, and the US dollar. The parts add up to the change in your account, to the cent. A dashed line shows the same money in one world index fund.
- **Explains any stretch of a chart.** Drag across a drop and see what caused it. A dashed line shows where the price would be if only the market and its sector had moved it, and circles mark the days the company moved on its own.
- **Points to the news only when there is some to find.** When a company moves far more than it usually does on its own, its recent headlines appear beside it.
- **Tells skill from luck.** Your picks added $2,000 beyond their markets and sectors. Chance alone would do that 71% of the time, and it says so.
- **Works on your real trades.** Import the CSV your broker exports. It stays in your browser, stock splits are handled, and trades without a price get that day's close. Or practise with $100,000 CAD, buying today or on any past date.
- **Links to an explanation.** Copy a link to any stretch of a chart, and it opens on the same days with the same split.
- **Asks one good question.** With your own free Gemini key, ask what happened over the days on screen. The prompt contains the exact split, so the answer explains only the company's own part, with links to its sources.

![NVIDIA over six months with a stretch selected and split into the US market, chip stocks and NVIDIA itself](docs/screenshot-chart.png)

## Does the split hold up?

Each day is judged only by the 250 trading days before it. Over 73 companies and 27,747 days:

| Method | Daily movement explained (middle company) |
|---|---|
| Subtract the index from the stock | 11.5% |
| Market part | 12.9% |
| **Market and sector parts** | **43.2%** |

Big companies are part of their own sector fund, which flatters that last number. Comparing each company only with *other* companies in its sector gives 31% instead of 43%: still more than twice what the market explains alone. It does poorly for companies that go their own way (GameStop 1%).

The luck figure is checked the same way. Results it calls rarer than 1 in 20 came up 6% to 8% of the time, so it's slightly too quick to see skill. [docs/attribution.md](docs/attribution.md) covers the method and what it can't tell you, and `npx vite-node scripts/check-attribution.ts` reruns the check on current prices.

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
- **No server of my own.** It's a static site. Signed-in trades are checked and settled by a Postgres trigger. The browser supplies the trade price, which is fine for paper money but wouldn't be for real money.

Built with Preact, Signals, TypeScript, Vite and Tailwind CSS. The charts are hand-written SVG. [`DESIGN.md`](DESIGN.md) has the visual rules.

## Run it

Needs Node.js 22 or newer.

```bash
git clone https://github.com/Tofaluu/track-market.git
cd track-market
npm install
npm run dev
```

Everything except signing in works straight away. For accounts, copy `.env.local.example` to `.env.local` and add a Supabase URL and publishable key.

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
