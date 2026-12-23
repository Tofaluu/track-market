// Answers from Gemini about a stock or the whole portfolio, written from a live Google Search and returned with their pages.
import type { Split } from "../attribution";
import type { Benchmarks } from "../benchmarks";
import { formatPart } from "../explainMove";

const KEY = "marketpulse_gemini_api_key";

export function getGeminiApiKey(): string {
  try {
    return localStorage.getItem(KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function setGeminiApiKey(key: string) {
  try {
    if (key.trim()) localStorage.setItem(KEY, key.trim());
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is blocked, so the key can't be kept
  }
}

/** Searching can take a while, but past this it rarely comes back at all */
const PATIENCE_MS = 60_000;
// Tried in order, so a retired or stuck model doesn't take research down with it
const MODELS = ["gemini-3.8-flash", "gemini-3.1-flash-lite"];

export type Source = { title: string; url: string };
/** `text` is Markdown whose [1]-style marks point into `sources`. */
export type Answer = { text: string; sources: Source[] };

/** Puts a numbered mark after each claim Google tied to a page, and lists the pages in the order they're first cited. */
export function withCitations(text: string, grounding: any): Answer {
  const chunks: any[] = grounding?.groundingChunks ?? [];
  const sources: Source[] = [];
  const numberOf = new Map<number, number>();
  // The offsets are in UTF-8 bytes, not characters
  const bytes = new TextEncoder().encode(text);
  const decoder = new TextDecoder();
  const supports = [...(grounding?.groundingSupports ?? [])]
    .filter((support) => typeof support.segment?.endIndex === "number")
    .sort((a, b) => a.segment.endIndex - b.segment.endIndex);

  let marked = "";
  let from = 0;
  for (const support of supports) {
    const numbers = new Set<number>();
    for (const index of support.groundingChunkIndices ?? []) {
      const page = chunks[index]?.web;
      if (!page || !/^https:\/\//.test(page.uri)) continue;
      if (!numberOf.has(index)) {
        const same = sources.findIndex((source) => source.title === page.title);
        numberOf.set(index, same >= 0 ? same + 1 : sources.push({ title: page.title || new URL(page.uri).hostname, url: page.uri }));
      }
      numbers.add(numberOf.get(index)!);
    }
    marked += decoder.decode(bytes.slice(from, support.segment.endIndex));
    from = Math.max(from, support.segment.endIndex);
    if (numbers.size > 0) marked += [...numbers].sort((a, b) => a - b).map((number) => `[${number}]`).join("");
  }
  return { text: marked + decoder.decode(bytes.slice(from)), sources };
}

export async function ask(prompt: string): Promise<Answer> {
  const key = getGeminiApiKey();
  if (!key) throw new Error("Add a Gemini API key in Settings first.");
  let problem = "Gemini didn’t answer. Try again in a moment.";
  for (const model of MODELS) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      signal: AbortSignal.timeout(PATIENCE_MS),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        // Tying news to a price move takes care: "low" was three times faster, but it stretched weak stories to fit
        generationConfig: { thinkingConfig: { thinkingLevel: "medium" } },
      }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    if (!response) continue;
    if (!response.ok) {
      problem = body?.error?.message ?? problem;
      // Missing or overloaded: another model may still work. Anything else would fail the same way again.
      if (response.status === 404 || response.status === 503) continue;
      throw new Error(problem);
    }
    const candidate = body?.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).map((part: any) => (part.thought ? "" : (part.text ?? ""))).join("").trim();
    if (text) return withCitations(text, candidate.groundingMetadata);
  }
  throw new Error(problem);
}

const today = () => `Today is ${new Date().toLocaleDateString("en-US", { dateStyle: "full", timeZone: "America/New_York" })}.`;

const RULES = `Search the web first, and rely only on what you find for anything outside these figures. Prefer company filings and established news outlets over forums, videos and blogs. Use the latest figures published, and leave out anything about a person's private life.
Write under 150 words in plain English, explaining any finance term you can't avoid. Start with the answer in one or two sentences. Then use short bullet points with a bold lead-in where they help. Give dates for events and periods for figures, written like Dec 23. Round the reader's money to the dollar and company totals to a tenth of a billion, but give amounts per share to the cent. Take each event's date from the source, not from when the article was published. If something important isn't settled or you couldn't confirm it, say so once.
Do not recommend buying, selling or holding, and do not predict the price. No headings, introduction or closing summary.`;

/** A stretch of days to explain, from the close on `from` to the close on `to`. */
export type MoveRequest = { symbol: string; name: string; split: Split; from: string; to: string; benchmarks: Benchmarks };

export function movePrompt({ symbol, name, split, from, to, benchmarks }: MoveRequest): string {
  const sector = benchmarks.sector ? `, ${benchmarks.sector.name.toLowerCase()} explain ${formatPart(split.sector)}` : "";
  return `${today()} You are helping someone who is learning to invest understand ${name} (${symbol}).

From the close on ${from} to the close on ${to}, ${name}'s stock moved ${formatPart(split.total)}. A regression on the past year of prices says the market explains ${formatPart(split.market)}${sector}, and the company itself ${formatPart(split.own)}. These figures are exact, and the reader has them on screen: don't repeat or explain them, and quote no other price figures.
Explain the company's own part. Name the dated events between ${from} and ${to} that plausibly caused it, most important first. If you find nothing that would explain it, say so plainly; do not stretch old or general news to fit.

${RULES}`;
}

/** A question about one company, with no figures of its own to go by. */
export const stockPrompt = (name: string, symbol: string, question: string) =>
  `${today()} You are helping someone who is learning to invest understand ${name} (${symbol}).

They ask: ${question}

${RULES}`;

/** `facts` is everything on screen about the portfolio, already worked out. */
export const portfolioPrompt = (facts: string, question: string) =>
  `${today()} You are helping someone who is learning to invest understand their own portfolio.

These figures are exact and worked out by the app. Use them, never recalculate or contradict them, and quote no other price figures:
${facts}

They ask: ${question}

${RULES}`;
