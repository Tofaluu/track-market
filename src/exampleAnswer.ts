// A real answer, kept so visitors without a Gemini key can see what one looks like.
import type { Answer } from "./services/gemini";

export const EXAMPLE = {
  company: "ExxonMobil",
  title: "How it makes money",
  writtenOn: "December 23, 2026",
  answer: {
    text: "ExxonMobil is an integrated energy and petrochemical giant that makes money by producing crude oil and natural gas, refining them into commercial fuels, and manufacturing industrial chemicals[1][2]. \n\n* **How it makes money:** In full-year 2025, ExxonMobil generated $332.2 billion in total revenue[3]. Its rough segment shares were:\n  * **Energy Products (~75%):** Refining and marketing transportation fuels like gasoline and diesel[1][2].\n  * **Upstream (~12%):** Exploring and extracting crude oil and natural gas (which generates the bulk of net profit)[1][2].\n  * **Chemical Products (~7%):** Manufacturing commodity petrochemicals and plastics[1].\n  * **Specialty Products (~5%):** Selling lubricants, synthetic basestocks, and waxes[1][2].\n* **Main competitors:** Global integrated \"majors\" including Chevron, Shell, BP, and TotalEnergies, alongside national oil companies[4].\n* **What changed over the past year (2026):**\n  * **Refining-driven surge:** In Q3 2026 (quarter ended September 30), GAAP net profit doubled year-over-year to $15.4 billion[2][5]. This surge was propelled by high refining margins due to global fuel disruptions[2], offsetting softer upstream crude prices[2]. \n  * **Production expansion:** The company ramped up low-cost production in Guyana and the Permian Basin[2][6].\n  * **Corporate reincorporation:** Effective mid-2026, the parent organization completed a corporate redomiciliation, transitioning to ExxonMobil Holdings Corporation under Texas law[7].\n  * **Disputed outlook:** Refining margin durability remains uncertain, as management and analysts dispute how long elevated fuel spreads will last once global refining capacity normalizes[4][8].",
    sources: [
      {
        title: "bullfincher.io",
        url: "https://bullfincher.io/companies/exxon-mobil-corporation/revenue-by-segment"
      },
      {
        title: "ogj.com",
        url: "https://www.ogj.com/general-interest/companies/news/55415606/exxonmobil-third-quarter-profit-doubles-as-refining-margins-surge"
      },
      {
        title: "chemnet.com",
        url: "https://news.chemnet.com/news-2227.html"
      },
      {
        title: "investing.com",
        url: "https://ca.investing.com/news/stock-market-news/exxonmobil-q3-2026-slides-record-refining-drives-earnings-beat-93CH-4920058"
      },
      {
        title: "stocktitan.net",
        url: "https://www.stocktitan.net/sec-filings/XOM/10-q-exxon-mobil-holdings-corp-quarterly-earnings-report-61aafa602bb4.html"
      },
      {
        title: "alpha-sense.com",
        url: "https://www.alpha-sense.com/earnings/xom/"
      },
      {
        title: "exxonmobil.com",
        url: "https://investor.exxonmobil.com/sec-filings/all-sec-filings/content/0002115436-26-000020/0002115436-26-000020.pdf"
      },
      {
        title: "tradingkey.com",
        url: "https://www.tradingkey.com/news/earnings/262260366"
      }
    ]
  } satisfies Answer,
};
