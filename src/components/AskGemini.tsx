// Questions for Gemini about what's on screen, and its answer with the pages it came from.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Marked } from "marked";
import { ask, getGeminiApiKey, type Answer } from "../services/gemini";
import { AiSettingsModal } from "./AiSettingsModal";
import { btn, input, size } from "./ui";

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

/** `example` names the saved answer shown to someone without a key. */
export type Suggestion = { label: string; prompt: string; example?: string };
type Shown = { question: string; answer: Answer; savedOn?: string; corrected?: boolean };
type Example = Answer & { savedOn: string; corrected?: boolean };
/** Loaded only for someone without a key */
const examples = signal<Record<string, Example>>({});
const exampleOf = (suggestion: Suggestion) => (suggestion.example ? examples.value[suggestion.example] : undefined);

// Answers survive looking at something else and coming back
const answers = new Map<string, Shown>();

type AskGeminiProps = {
  title: string;
  /** What the answers are about. An answer is only shown beside the numbers it was given. */
  scope: string;
  suggestions: Suggestion[];
  promptFor: (question: string) => string;
  placeholder: string;
  /** What Google gets to see */
  children?: ComponentChildren;
};

export function AskGemini({ title, scope, suggestions, promptFor, placeholder, children }: AskGeminiProps) {
  const [, redraw] = useState(0);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState<{ scope: string; question: string } | null>(null);
  const [failure, setFailure] = useState<{ scope: string; message: string } | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const latest = useRef(0);
  useEffect(() => setQuestion(""), [scope]);

  const hasKey = getGeminiApiKey() !== "";
  useEffect(() => {
    if (!hasKey) import("../exampleAnswers.json").then((file) => (examples.value = file.default), () => {});
  }, [hasKey]);
  const shown = answers.get(scope);
  const html = useMemo(() => (shown ? answerHtml(shown.answer) : ""), [shown]);
  const isAsking = asking?.scope === scope;
  // Without a key, a button that can't answer would be a dead end
  const offered = hasKey ? suggestions : suggestions.filter(exampleOf);
  const hasExamples = !hasKey && offered.length > 0;

  const show = (next: Shown) => {
    answers.set(scope, next);
    redraw((count) => count + 1);
  };
  const run = async (label: string, prompt: string, example?: Example) => {
    setFailure(null);
    if (!hasKey) return example ? show({ question: label, answer: example, savedOn: example.savedOn, corrected: example.corrected }) : setIsSettingsOpen(true);
    const request = ++latest.current;
    setAsking({ scope, question: label });
    try {
      show({ question: label, answer: await ask(prompt) });
    } catch (error) {
      setFailure({ scope, message: error instanceof Error ? error.message : "Gemini didn’t answer." });
    }
    if (request === latest.current) setAsking(null);
  };

  return (
    <section aria-label={title} class="mt-8 shrink-0">
      <div class="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 class="text-sm font-semibold text-ink">{title}</h3>
        <p class="text-xs text-ink-subtle">{hasExamples ? "Saved answers below. Your own questions need a free Gemini key." : hasKey ? children : "Needs your own free Gemini key."}</p>
      </div>
      <form
        class="mt-2 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const asked = question.trim();
          if (asked && !isAsking) void run(asked, promptFor(asked));
        }}
      >
        <input aria-label={title} value={question} maxLength={300} autocomplete="off" onInput={(event) => setQuestion(event.currentTarget.value)} placeholder={placeholder} class={`${input} h-9 min-w-0 flex-1`} />
        <button type="submit" disabled={isAsking || !question.trim()} class={`${btn.secondary} h-9 px-3.5 text-sm`}>
          Ask
        </button>
      </form>
      <div class="mt-2 flex flex-wrap gap-2">
        {offered.map((suggestion) => (
          <button key={suggestion.label} type="button" disabled={isAsking} aria-pressed={shown?.question === suggestion.label} onClick={() => void run(suggestion.label, suggestion.prompt, exampleOf(suggestion))} class={`${btn.secondary} ${size.sm} max-sm:h-9 aria-pressed:bg-raised-hover aria-pressed:text-ink`}>
            {suggestion.label}
          </button>
        ))}
        {hasKey && (
          <button type="button" onClick={() => setIsSettingsOpen(true)} class={`${btn.ghost} ${size.sm} max-sm:h-9`}>
            Change key
          </button>
        )}
      </div>
      <div aria-live="polite">
        {isAsking ? (
          <p class="mt-4 text-sm text-ink-muted">Searching the web…</p>
        ) : (
          shown && (
            <article class="enter-fade mt-4 max-w-[72ch]">
              <h4 class="text-sm font-semibold text-ink">{shown.question}</h4>
              <div class="ai-markdown mt-1.5" dangerouslySetInnerHTML={{ __html: html }} />
              <p class="mt-3 text-xs text-ink-subtle">
                {shown.savedOn
                  ? `A real answer from Gemini, saved ${shown.savedOn}${shown.corrected ? ", with mistakes corrected" : ""}. Prices have moved since.`
                  : shown.answer.sources.length > 0
                    ? "Written by Gemini from a web search. It can be wrong, so check the sources."
                    : "Written by Gemini, which gave no sources this time. Treat it as unchecked."}
              </p>
            </article>
          )
        )}
      </div>
      {failure?.scope === scope && !isAsking && (
        <p role="alert" class="mt-3 text-sm text-down">
          {failure.message}{" "}
          <button type="button" onClick={() => setIsSettingsOpen(true)} class="underline underline-offset-[3px]">
            Check API key
          </button>
        </p>
      )}
      <AiSettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </section>
  );
}
