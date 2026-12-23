# How a move is split

TrackMarket splits a stock's move into three parts that add up to the whole:

1. **The market**: how much the stock usually follows SPY (or XIC.TO for Toronto listings), times what the market did.
2. **The sector**: what the stock's sector fund did beyond the market, times how much the stock usually follows that.
3. **The company itself**: everything left over.

"Usually" means a least-squares fit on the 250 trading days before the day being explained. A day is never judged by itself or by anything that came after it. The code is `src/attribution.ts`, with no AI and no server involved.

## Does it hold up?

`npx vite-node scripts/check-attribution.ts` runs it on every company in the built-in directory, using about 18 months of daily prices. On December 23, 2026 (73 companies, 27,747 days):

| Method | Daily movement explained (middle company) |
| --- | --- |
| Subtract the index from the stock | 11.5% |
| Market part | 12.9% |
| Market and sector parts | 43.2% |

Adding the sector helped 70 of the 73. It works best where a sector really moves together (ExxonMobil 83%, though see below) and barely at all for companies that go their own way (Spotify 8%, GameStop 1%).

A company's own part counts as "bigger than usual" past 2 standard deviations and "far bigger" past 3. That was 5.4% and 1.6% of days.

## Is the sector fund cheating?

Partly. ExxonMobil is a large share of the energy fund it's compared with, so the fund already contains some of ExxonMobil's own news. The script repeats the check with each sector stood in for by the average of the *other* companies in it, for the 64 companies with at least three:

| | Sector fund | Average of the others |
| --- | --- | --- |
| Middle company | 43.2% | 30.7% |
| Royal Bank | 76.3% | 64.0% |
| NVIDIA | 54.8% | 46.4% |
| Tesla | 45.5% | 36.9% |

The true figure is probably in between: an average of a few companies is a rougher picture of a sector than a fund of hundreds. The app uses the fund.

## Skill or luck?

"Chance alone would move them that far 71% of the time" compares what your companies added on their own with how much they usually swing on their own, over the same days. It adds up each day's usual swing as if every day and company were independent, and reads the answer off the normal curve.

If that's right, results rarer than 5% should come up about 5% of the time for ordinary companies. On the same 73:

| Stretch | Called under 5% | Under 20% | Under 50% |
| --- | --- | --- | --- |
| 21 days | 6.9% | 23.1% | 50.5% |
| 63 days | 5.9% | 24.0% | 55.7% |
| 126 days | 7.8% | 23.7% | 55.7% |

So it's a little too quick to call something unusual, because real prices have more extreme days than the normal curve expects. Read 4% as "worth a look", not proof.

## What it can't tell you

- **It describes, it doesn't prove.** The parts show what a stock moved along with, not what caused the move.
- **Long stretches exaggerate.** Each day's parts are scaled by what the stock was worth that day, so over years the market's part of a stock that has grown tenfold dwarfs what the market did. The chart splits a year at most, and shows the market's own move beside its part.
- **Habits change.** A company that has just changed its business is still judged by last year's behaviour.
- **Dividends are left out**, so a stock's ex-dividend day shows a small drop of its own.
- **Bitcoin stands in for a sector** for Coinbase and Strategy, because they follow it more closely than any fund of companies.
