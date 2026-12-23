# How a move is split

TrackMarket splits a stock's move into three parts that add up to the whole:

1. **The market**: how much the stock usually follows SPY (or XIC.TO for Toronto listings), times what the market did.
2. **The sector**: what the stock's sector fund did beyond the market, times how much the stock usually follows that.
3. **The company itself**: everything left over.

"Usually" means a least-squares fit on the 250 trading days before the day being explained. A day is never judged by itself or by anything that came after it. The code is `src/attribution.ts`, with no AI and no server involved.

## Does it hold up?

`npx vite-node scripts/check-attribution.ts` runs it on every company in the built-in directory, using about 18 months of daily prices. On December 23, 2026 (76 companies, 28,966 days):

| Method | Daily movement explained (middle company) |
| --- | --- |
| Subtract the index from the stock | 11.5% |
| Market part | 12.9% |
| Market and sector parts | 44.2% |

Adding the sector helped 73 of the 76. It works best where a sector really moves together (ExxonMobil 83%, though see below) and barely at all for companies that go their own way (Spotify 8%, GameStop 1%).

A company's own part counts as "bigger than usual" past 2 standard deviations and "far bigger" past 3. That was 5.4% and 1.5% of days.

## Is the sector fund cheating?

Partly. ExxonMobil is a large share of the energy fund it's compared with, so the fund already contains some of ExxonMobil's own news. The script repeats the check with each sector stood in for by the average of the *other* companies in it, for the 63 companies with at least three:

| | Sector fund | Average of the others |
| --- | --- | --- |
| Middle company | 43.2% | 30.7% |
| Royal Bank | 76.3% | 64.0% |
| NVIDIA | 54.8% | 46.4% |
| Tesla | 45.5% | 36.9% |

The true figure is probably in between: an average of a few companies is a rougher picture of a sector than a fund of hundreds. The app uses the fund.

## Adding days up

One day's parts add up to that day's move. Over a longer stretch they don't simply add, because growth multiplies.

An earlier version turned each day into dollars and added those. That goes wrong over years. NVIDIA from June 2018 to December 2026 is up about 21-fold and well ahead of chip stocks, yet it showed the company *losing* its owner $26,000, because the last fall came on a balance twenty times the size of the first gains.

Now each batch of shares has its growth split on a log scale, where parts do add, and is then scaled to the dollars it really made (Carino's linking). Batches are sold oldest first. The parts still come to the exact gain, over any stretch. A test covers a stock that rises 20-fold and then halves.

## Skill or luck?

"Chance alone would move them that far 76% of the time" compares two things: what your companies added on their own, and how much that part swings from day to day. Every day's own parts are added up across the portfolio first, so companies that move together count as one bet and not several. The total is divided by the size of the daily swings and read off the normal curve.

It answers "how often would random days add up to this much?" It does not say how likely you are to be skilled.

If it's right, blind picks should come out rarer than 5% about 5% of the time. The script picks portfolios at random from the 76 companies, 2,000 times for each row:

| Picked blindly | Stretch | Called under 5% | Under 20% | Under 50% |
| --- | --- | --- | --- | --- |
| 1 company | 126 days | 5.8% | 20.3% | 50.3% |
| 6 companies | 63 days | 4.7% | 20.8% | 52.3% |
| 6 companies | 126 days | 5.4% | 21.6% | 51.2% |
| 6 companies | 250 days | 4.4% | 21.2% | 51.4% |
| 6 in one sector | 63 days | 8.6% | 26.6% | 56.8% |
| 6 in one sector | 126 days | 6.8% | 24.1% | 49.6% |

It holds for ordinary portfolios. For one crowded into a single sector it's too quick to call a result unusual. All the picks share the same 18 months, so these are not 2,000 independent tests.

### Looking more than once

That figure is right for one day picked in advance. Nobody uses an app that way: they look again and again, and a number that wanders will dip under 5% sooner or later. So the words above it ("Hard to put down to luck") don't come from it. They use Robbins' mixture bound, which limits the chance of *ever* being wrong, on any day someone looks, to 5%. The same bound gives "at this pace it would take about 6 more years to tell".

The script plays 400 blind pickers who check every day for a year:

| Picked blindly | Ever under 5% | Ever told it's not luck |
| --- | --- | --- |
| 1 company | 30.0% | 2.5% |
| 6 companies | 32.8% | 1.5% |
| 6 in one sector | 46.0% | 0.5% |

The bound assumes the size of the daily swings is known. The app estimates it from the same days, so the 5% is not a strict guarantee, which is why it's checked here.

An earlier version added up each company's usual swing as if they were all independent. It called 14% of single-sector portfolios unusual over 126 days, which is why it was replaced.

## What it rides on

The app replays the past year with today's holdings and splits each day as above. A source's share is how much it moves together with the whole portfolio, divided by the portfolio's own variance, so the shares add up to 100%. The "10% drop" figure is the average of how strongly each stock follows its market, weighted by what it's worth. Exchange rates and cash are left out.

The bound holds for looking again and again from one starting day. It does not hold for a stretch someone dragged out because it looked good, so nothing is judged there. Every dollar put in counts the same, whatever it grew to: weighting days by the balance would let winners pick their own weights.

The odds are for the companies' average day, and the dollars are what the days compounded to. A very jumpy stock can beat its sector on the average day and still lose money, because a 50% fall needs a 100% rise to undo. When the two point different ways, no odds are given.

### Trades picked in hindsight

Anyone can enter a purchase of NVIDIA dated 2022 and look brilliant. A trade typed in more than a week after its date is marked, and while a portfolio has one there is no verdict on luck, and its reason is never scored. Trades from a broker's file are taken at their word, since the app can't tell a real file from an edited one.

### Before buying

"To look like more than luck within a year, NVIDIA would have to beat its market and sector by about 110%" is the same bound turned around: how big a year's own part would have to be to pass it, if the company keeps swinging as it did over the past year.

### Against blind picks

The dots replace each of your companies with a random one from a list of 5 to 16 in the same sector fund, for the same money and the same days. Funds are left out. The lists are companies that are well known *today*, so they leave out the ones that failed, and the crowd does better than a real one would have.

It draws 1,000 times. Two companies can leave fewer ways to pick than that, so then it goes through every one. With a single company there is nothing to draw, so it lists what the same money would have made in each of the others.

## Dividends and money put in

The portfolio counts dividends, by Yahoo's ex-dividend dates and before tax. Each stock, its market and its sector are split with their dividends put back in, so a payout isn't mistaken for a bad day. They arrive as cash. A spin-off is treated as if its shares were sold for cash on the day, since Yahoo gives its value but not which company it was. When an imported file lists the new shares, that cash buys them. The index fund it's compared with pays its dividends as cash too, so a portfolio holding only that fund comes out level with it. An account saved in the database pays no dividends, so it's compared without them.

An imported file says what was bought, not when money was deposited. The app assumes money went in on the day the cash ran short, and that sales stayed as cash. Percentages are the gain over everything put in.

Fees in the file are added to what a trade cost, and show under "Trade timing and fees". Shares moved in from another broker count from that day, at that day's price, since the file doesn't say what they cost.

If any price can't be loaded, including a sector fund's, nothing is shown. Leaving the fund out would quietly move its part onto the company.

"The same money left in VT" puts every deposit into the fund on the day it arrived and never touches it, with dividends reinvested. A second account explains the gap: it buys and sells the fund whenever you bought and sold anything. You against that one is what your picks did. That one against the fund left alone is what selling and holding cash did, including sale money you may really have spent elsewhere.

Practice money that no trade ever needed is left out of both, since nobody chose to hold it. The page says how much that was.

In that second account, each buy spends the same *share* of its cash as yours did, and each sale sells the same share of what that buy became. Copying the dollar amounts instead breaks once you sell a big winner: the fund never grew that much, so the account would sell shares it doesn't have, and its value goes below zero. Tests check that it can't, and that an account holding only the fund matches it exactly.

## What it can't tell you

- **It describes, it doesn't prove.** The parts show what a stock moved along with, not what caused the move.
- **Long stretches multiply.** Up to about half a year, a stock's parts add up to its move. Past that, sums stop making sense (a part can come to −293%), so the page shows what each part multiplied the price by: the market alone, then its sector on top, then the company. The first two together are where the price would be without the company, which is also the dashed line on the chart.
- **Habits change.** A company that has just changed its business is still judged by last year's behaviour.
- **A stock's own page follows its price**, so an ex-dividend day shows a small drop of its own there. Dividends are given beside it.
- **New listings start unexplained.** A split needs about six months of prices, so what a stock did before that is shown as "Couldn't be split" and not credited to the company.
- **Leaning funds aren't the market.** Funds of a whole market count as the market. Ones that lean one way, like the Nasdaq 100 or small companies, are split into the market and their own part.
- **World funds hide some currency.** A fund like VT or XEQT holds stocks in dozens of currencies, and all of its movement counts as the market. Canadian funds holding only US stocks, like VFV, do have their US dollar part taken out, unless they hedge it.
- **Foreign companies are only partly covered.** Large Chinese, Brazilian and Indian companies, and Japanese and European banks, are compared with a fund for their home market, and BHP and Rio Tinto with miners worldwide. Alibaba used to be compared with US consumer stocks, which explained 15% of its daily moves; Chinese internet stocks explain 65%, though Alibaba is a large part of that fund. The funds were picked by looking at the past year, so that gain is flattered. Other foreign companies keep the US sector, and when it explains under 20% the page says to take the split as rough.
- **Some sectors have no fund.** Canadian telecoms are compared with the market alone, and the app says so. Canadian healthcare and consumer companies are compared with worldwide funds.
- **Bitcoin stands in for a sector** for Coinbase and Strategy, because they follow it more closely than any fund of companies. Before 2024 there was no big Bitcoin fund, so Bitcoin's own price is used, which closes a few hours later than the stock market.
