// Asks Gemini which news lies behind the company's own part of a move, and shows the answer with its sources.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Marked } from "marked";
import { getGeminiApiKey, research, type Answer, type MoveRequest } from "../services/gemini";
import { AiSettingsModal } from "./AiSettingsModal";
import { btn, size } from "./ui";

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The answer can quote web pages, so HTML in it is shown as text, and only web addresses become links
const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    image: ({ text }) => escapeHtml(text),
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      return /^https?:\/\//i.test(href) ? `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${text}</a>` : text;
    },
  },
});

/** Turns [1] into a link to that source. Runs on finished HTML, so it can't be fooled by Markdown. */
export const answerHtml = (answer: Answer) =>
  (markdown.parse(answer.text) as string).replace(/\[(\d+)\]/g, (mark, number) => {
    const source = answer.sources[Number(number) - 1];
    return source ? `<a class="citation" href="${escapeHtml(source.url)}" target="_blank" rel="noreferrer" title="${escapeHtml(source.title)}">${number}</a>` : mark;
  });

// Answers survive looking at something else and coming back
const answers = new Map<string, Answer>();
const keyOf = (request: MoveRequest) => `${request.symbol}/${request.from}/${request.to}`;

export function AskWhy({ request }: { request: MoveRequest }) {
  const key = keyOf(request);
  const shown = useRef(key);
  shown.current = key;
  const [, redraw] = useState(0);
  const [asking, setAsking] = useState("");
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  useEffect(() => setFailure(null), [key]);

  const answer = answers.get(key);
  const html = useMemo(() => (answer ? answerHtml(answer) : ""), [answer]);

  const ask = async () => {
    if (!getGeminiApiKey()) return setIsSettingsOpen(true);
    setAsking(key);
    setFailure(null);
    try {
      answers.set(key, await research(request));
    } catch (error) {
      if (shown.current === key) setFailure({ key, message: error instanceof Error ? error.message : "Gemini didn’t answer." });
    }
    setAsking((current) => (current === key ? "" : current));
    redraw((count) => count + 1);
  };

  return (
    <div class="mt-3" aria-live="polite">
      {answer ? (
        <div class="enter-fade max-w-[72ch] rounded-lg border border-line px-4 py-3.5">
          <div class="ai-markdown" dangerouslySetInnerHTML={{ __html: html }} />
          <p class="mt-3 border-t border-line pt-2.5 text-xs text-ink-subtle">
            {answer.sources.length > 0 ? "Written by Gemini from a web search. It can be wrong, so check the sources." : "Written by Gemini, which gave no sources this time. Treat it as unchecked."}
          </p>
        </div>
      ) : asking === key ? (
        <p class="flex h-7 items-center text-xs text-ink-muted">Searching the news from those days…</p>
      ) : (
        <>
        <button type="button" onClick={() => void ask()} class={`${btn.secondary} ${size.sm}`}>
          Ask Gemini what happened
        </button>
        {getGeminiApiKey() && (
          <button type="button" onClick={() => setIsSettingsOpen(true)} class={`${btn.ghost} ${size.sm} ml-1`}>
            Change key
          </button>
        )}
        </>
      )}
      {failure?.key === key && (
        <p role="alert" class="mt-2 text-sm text-down">
          {failure.message}{" "}
          <button type="button" onClick={() => setIsSettingsOpen(true)} class="underline underline-offset-[3px]">
            Check API key
          </button>
        </p>
      )}
      <AiSettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </div>
  );
}
