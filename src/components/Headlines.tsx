import { useEffect, useState } from "preact/hooks";
import { fetchHeadlines, type Headline } from "../services/yahooFinance";

const agoFormat = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "narrow" });
function ago(time: number): string {
  const hours = Math.round((time - Date.now()) / 3_600_000);
  return hours > -24 ? agoFormat.format(Math.min(hours, -1), "hour") : agoFormat.format(Math.round(hours / 24), "day");
}

/** The newest headlines about a company from the past few days. Shows nothing when there are none. */
export function Headlines({ yahooSymbol, company, limit = 2 }: { yahooSymbol: string; company: string; limit?: number }) {
  const [loaded, setLoaded] = useState<{ symbol: string; headlines: Headline[] } | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void fetchHeadlines(yahooSymbol, company).then((headlines) => isCurrent && setLoaded({ symbol: yahooSymbol, headlines }));
    return () => {
      isCurrent = false;
    };
  }, [yahooSymbol]);

  const recent = loaded?.symbol === yahooSymbol ? loaded.headlines.filter((item) => Date.now() - item.publishedAt < 4 * 86_400_000).slice(0, limit) : [];
  if (recent.length === 0) return null;
  return (
    <ul class="enter-fade space-y-1.5 text-sm">
      {recent.map((item) => (
        <li key={item.link} class="flex min-w-0 items-baseline gap-2">
          <a href={item.link} target="_blank" rel="noreferrer" class="min-w-0 truncate text-ink-soft underline decoration-ink-faint underline-offset-[3px] hover:text-ink hover:decoration-ink">
            {item.title}
          </a>
          <span class="shrink-0 text-xs text-ink-subtle">
            {item.publisher}, {ago(item.publishedAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}
