# How a move is split

TrackMarket splits a stock's move into three parts that add up to the whole:

1. **The market**: how much the stock usually follows SPY (or XIC.TO for Toronto listings), times what the market did.
2. **The sector**: what the stock's sector fund did beyond the market, times how much the stock usually follows that.
3. **The company itself**: everything left over.

"Usually" means a least-squares fit on the 250 trading days before the day being explained. A day is never judged by itself or by anything that came after it. The code is `src/attribution.ts`, with no AI and no server involved.

## Does it hold up?

`npx vite-node scripts/check-attribution.ts` runs it on every company in the built-in directory, using about 18 months of daily prices. On December 23, 2026 (73 companies, 27,674 days):

| Method | Daily movement explained (middle company) |
| --- | --- |
| Subtract the index from the stock | 11.5% |
| Market part | 12.8% |
| Market and sector parts | 43.2% |

Adding the sector helped 70 of the 73. It works best where a sector really moves together (ExxonMobil 83%, Royal Bank 76%) and barely at all for companies that go their own way (Spotify 8%, GameStop 1%).

A company's own part counts as "bigger than usual" past 2 standard deviations and "far bigger" past 3. That was 5.4% and 1.6% of days.

## What it can't tell you

- **It describes, it doesn't prove.** The parts show what a stock moved along with, not what caused the move.
- **Big companies are inside their own sector fund.** Tesla is a large part of XLY, so some of Tesla's own news shows up as "sector".
- **Habits change.** A company that has just changed its business is still judged by last year's behaviour.
- **Dividends are left out**, so a stock's ex-dividend day shows a small drop of its own.
- **Bitcoin stands in for a sector** for Coinbase and Strategy, because they follow it more closely than any fund of companies.
