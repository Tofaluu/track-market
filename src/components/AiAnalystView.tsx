// Research view: answers from Gemini with the pages they came from.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { marked } from "marked";
import { addUp } from "../attribution";
import { EXAMPLE } from "../exampleAnswer";
import { companyName } from "../format";
import { getGeminiApiKey, research, type Answer, type Topic } from "../services/gemini";
import { store } from "../state";
import type { Stock } from "../stocks";
import { AiSettingsModal } from "./AiSettingsModal";
import { useMoveSplit } from "./useMoveSplit";
import { btn, input, label, size } from "./ui";

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Model output can quote web pages, so raw HTML in it is shown as text, never parsed.
marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
  },
});

type AiAnalystViewProps = {
  stock: Stock;
};

type Report = { topic: Topic; question: string; answer: Answer };

const TOPICS: { id: Exclude<Topic, "question">; title: string; blurb: string }[] = [
  { id: "week", title: "Why it moved this week", blurb: "News behind the company’s own part of the move" },
  { id: "business", title: "How it makes money", blurb: "What it sells, to whom, and who it competes with" },
  { id: "risks", title: "What could go wrong", blurb: "The biggest risks, and signs to watch for" },
];

const WEEK_DAYS = 5;

// Reports survive leaving the stock and coming back
const reports = new Map<string, Report>();

/** Turns [1] into a link to that source. Runs on finished HTML, so it can't be fooled by Markdown. */
const linkCitations = (html: string, answer: Answer) =>
  html.replace(/\[(\d+)\]/g, (mark, number) => {
    const source = answer.sources[Number(number) - 1];
    return source
      ? `<a class="citation" href="${escapeHtml(source.url)}" target="_blank" rel="noreferrer" title="${escapeHtml(source.title)}">${number}</a>`
      : mark;
  });

// A report writes itself in line by line at a steady reading pace, so a long one takes longer; the cap keeps it from
// holding back what's below the fold. styles.css draws the sweep.
const paceSweep = (event: AnimationEvent) => {
  const report = event.currentTarget as HTMLElement;
  if (event.target !== report || event.animationName !== "reveal-sweep") return;
  report.style.animationDuration = `${Math.round(Math.min(2400, Math.max(600, (report.offsetHeight + 120) / 0.6)))}ms`;
};

function AnswerBody({ answer }: { answer: Answer }) {
  const html = useMemo(() => linkCitations(marked.parse(answer.text) as string, answer), [answer]);
  return (
    <>
      <div class="ai-markdown" dangerouslySetInnerHTML={{ __html: html }} />
      {answer.sources.length > 0 && (
        <section aria-label="Sources" class="mt-6">
          <h4 class={label}>Sources</h4>
          <ol class="mt-2 space-y-1 text-sm">
            {answer.sources.map((source, i) => (
              <li key={source.url} class="flex gap-2">
                <span class="w-4 shrink-0 text-right text-ink-subtle tabular-nums">{i + 1}</span>
                <a href={source.url} target="_blank" rel="noreferrer" class="min-w-0 truncate text-ink-soft underline decoration-ink-faint underline-offset-[3px] hover:text-ink hover:decoration-ink">
                  {source.title}
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

export function AiAnalystView({ stock }: AiAnalystViewProps) {
  const [report, setReport] = useState<Report | null>(reports.get(stock.symbol) ?? null);
  const [activeTopic, setActiveTopic] = useState<Topic | null>(report?.topic ?? null);
  const [isLoading, setIsLoading] = useState(false);
  const [customQuestion, setCustomQuestion] = useState(report?.question ?? "");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const split = useMoveSplit(stock, "2y");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const topicListRef = useRef<HTMLUListElement>(null);
  const [marker, setMarker] = useState<{ top: number; height: number; glide: boolean } | null>(null);

  // The highlight behind the chosen report glides to the next one; it appears in place the first time, and the list
  // re-measures when its width changes and the blurbs rewrap
  useLayoutEffect(() => {
    const list = topicListRef.current;
    if (!list) return;
    const place = (glide: boolean) => {
      const chosen = list.querySelector<HTMLElement>('[aria-current="true"]');
      setMarker((prev) => (chosen ? { top: chosen.offsetTop, height: chosen.offsetHeight, glide: glide && prev !== null } : null));
    };
    place(true);
    const observer = new ResizeObserver(() => place(false));
    observer.observe(list);
    return () => observer.disconnect();
  }, [activeTopic]);

  // An answer that arrives after moving to another stock is kept for that stock, not shown under this one
  const current = useRef(stock.symbol);
  useEffect(() => {
    current.current = stock.symbol;
    const saved = reports.get(stock.symbol) ?? null;
    setReport(saved);
    setActiveTopic(saved?.topic ?? null);
    setCustomQuestion(saved?.question ?? "");
    setErrorMsg(null);
    setIsLoading(false);
  }, [stock.symbol]);

  const hasApiKey = Boolean(getGeminiApiKey());

  const runReport = async (topic: Topic, question = "") => {
    if (!hasApiKey) {
      setIsSettingsOpen(true);
      return;
    }
    if (isLoading) return;
    const { symbol } = stock;
    setActiveTopic(topic);
    setIsLoading(true);
    setErrorMsg(null);
    setReport(null);
    const days = split.status === "ready" ? split.days.slice(-WEEK_DAYS) : [];
    const week =
      split.status === "ready" && days.length > 0
        ? { split: addUp(days), from: days[0].from, to: days[days.length - 1].date, benchmarks: split.benchmarks }
        : undefined;
    try {
      const answer = await research({ symbol, name: companyName(stock.name), topic, question, week });
      const done = { topic, question, answer };
      reports.set(symbol, done);
      if (current.current === symbol) setReport(done);
    } catch (err) {
      if (current.current === symbol) setErrorMsg(err instanceof Error ? err.message : "Gemini didn’t answer.");
    } finally {
      if (current.current === symbol) setIsLoading(false);
    }
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(
        [report!.answer.text, ...report!.answer.sources.map((source, i) => `[${i + 1}] ${source.title} ${source.url}`)].join("\n"),
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      store.showToast("Couldn’t copy. Select the text and copy it manually.");
    }
  };

  const reportTitle =
    activeTopic === "question" ? (report?.question ?? customQuestion) : TOPICS.find((t) => t.id === activeTopic)?.title ?? "";

  return (
    <div class="flex min-h-0 flex-1 flex-col bg-canvas">
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto grid max-w-6xl gap-8 px-4 py-6 sm:px-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <nav aria-label="Reports" class="space-y-6">
            <div>
              <h3 class={label}>Reports</h3>
              <ul ref={topicListRef} class="relative mt-2 space-y-0.5">
                {marker && (
                  <span
                    aria-hidden="true"
                    class={`pointer-events-none absolute inset-x-0 top-0 rounded-md bg-raised-hover ${
                      marker.glide ? "transition-[transform,height] duration-200 ease-out" : ""
                    }`}
                    style={{ transform: `translateY(${marker.top}px)`, height: `${marker.height}px` }}
                  />
                )}
                {TOPICS.map((topic, i) => (
                  <li key={topic.id} class="enter-rise" style={{ "--enter-delay": `${i * 35}ms` }}>
                    <button
                      type="button"
                      onClick={() => runReport(topic.id)}
                      disabled={isLoading}
                      aria-current={activeTopic === topic.id ? "true" : undefined}
                      class={`relative w-full rounded-md px-3 py-2 text-left transition-colors disabled:cursor-wait ${
                        activeTopic === topic.id ? "" : "hover:bg-raised"
                      }`}
                    >
                      <span class="block text-sm font-medium text-ink">{topic.title}</span>
                      <span class="block text-xs text-ink-muted">{topic.blurb}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (customQuestion.trim()) runReport("question", customQuestion.trim());
              }}
              class="enter-rise space-y-2"
              style={{ "--enter-delay": "140ms" }}
            >
              <label for="research-question" class={label}>
                Ask a question
              </label>
              <textarea
                id="research-question"
                rows={3}
                value={customQuestion}
                onInput={(e) => setCustomQuestion((e.target as HTMLTextAreaElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    (e.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
                  }
                }}
                placeholder={`e.g. How exposed is ${stock.symbol} to interest rates?`}
                class={`${input} resize-none py-2`}
              />
              <button type="submit" disabled={isLoading || !customQuestion.trim()} class={`${btn.secondary} ${size.md} w-full`}>
                Ask
              </button>
            </form>
          </nav>

          <article aria-live="polite" aria-busy={isLoading} class="enter-fade min-w-0" style={{ animationDelay: "60ms", animationFillMode: "backwards" }}>
            {errorMsg ? (
              <div role="alert" class="max-w-prose">
                <h3 class="text-sm font-semibold text-ink">No answer</h3>
                <p class="mt-1 text-sm text-ink-muted">{errorMsg}</p>
                <div class="mt-3 flex gap-2">
                  {activeTopic && (
                    <button
                      type="button"
                      onClick={() => runReport(activeTopic, activeTopic === "question" ? customQuestion : undefined)}
                      class={`${btn.secondary} ${size.md}`}
                    >
                      Try again
                    </button>
                  )}
                  <button type="button" onClick={() => setIsSettingsOpen(true)} class={`${btn.ghost} ${size.md}`}>
                    Check API key
                  </button>
                </div>
              </div>
            ) : isLoading ? (
              <div class="enter-fade max-w-[72ch]">
                <p class="text-sm text-ink-muted">
                  Searching the web and writing {reportTitle ? `“${reportTitle}”` : "the report"} for {stock.symbol}…
                </p>
                <div class="mt-5 space-y-3" aria-hidden="true">
                  {[92, 100, 84, 96, 70].map((w, i) => (
                    <div key={i} class="h-3 animate-pulse rounded bg-raised" style={{ width: `${w}%` }} />
                  ))}
                </div>
              </div>
            ) : report ? (
              <div key={`${stock.symbol}:${activeTopic}`} class="reveal-sweep max-w-[72ch]" onAnimationStart={paceSweep}>
                <div class="mb-5 flex items-baseline justify-between gap-4 border-b border-line pb-3">
                  <h3 class="text-base font-semibold text-balance text-ink">{reportTitle}</h3>
                  <button type="button" onClick={copyReport} class={`${btn.ghost} ${size.sm} shrink-0`}>
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <AnswerBody answer={report.answer} />
                <p class="mt-6 border-t border-line pt-3 text-xs text-ink-subtle">
                  {report.answer.sources.length > 0
                    ? "Written by Gemini from a web search. It can be wrong, so check the sources."
                    : "Written by Gemini, which gave no sources this time. Treat it as unchecked."}
                </p>
              </div>
            ) : hasApiKey ? (
              <div class="max-w-prose">
                <h3 class="text-sm font-semibold text-ink">Pick a report</h3>
                <p class="mt-1 text-sm text-ink-muted">
                  Each one searches the web first and links to what it found. You can also ask your own question.
                </p>
              </div>
            ) : (
              <div class="max-w-prose">
                <h3 class="text-sm font-semibold text-ink">Research needs a Gemini API key</h3>
                <p class="mt-1 text-sm text-ink-muted">
                  Keys are free from Google AI Studio. Yours stays in this browser. Everything else in TrackMarket works without one.
                </p>
                <button type="button" onClick={() => setIsSettingsOpen(true)} class={`${btn.primary} ${size.md} mt-3`}>
                  Add API key
                </button>
                <section aria-labelledby="example-heading" class="mt-8 max-w-[72ch] rounded-lg border border-line px-5 py-4">
                  <h3 id="example-heading" class="text-sm font-semibold text-ink">
                    {EXAMPLE.company}: {EXAMPLE.title.toLowerCase()}
                  </h3>
                  <p class="mb-4 mt-0.5 text-xs text-ink-subtle">An example Gemini wrote on {EXAMPLE.writtenOn}. It can be wrong, so check the sources.</p>
                  <AnswerBody answer={EXAMPLE.answer} />
                </section>
              </div>
            )}
          </article>
        </div>
      </div>

      <AiSettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </div>
  );
}
