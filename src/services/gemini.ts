// Research answers from Gemini, written from a live Google Search and returned with the pages they came from.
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

// Tried in order, so a retired model doesn't take research down with it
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

async function ask(prompt: string, thinkingLevel: "low" | "medium"): Promise<Answer> {
  const key = getGeminiApiKey();
  if (!key) throw new Error("Add a Gemini API key in Settings first.");
  let problem = "Gemini didn’t answer. Try again in a moment.";
  for (const model of MODELS) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { thinkingConfig: { thinkingLevel } },
      }),
    });
    const body = await response.json().catch(() => null);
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

export type Topic = "week" | "business" | "risks" | "question";

export type ResearchRequest = {
  symbol: string;
  name: string;
  topic: Topic;
  question?: string;
  /** How the past week's move splits, so the answer explains the part that needs explaining */
  week?: { split: Split; from: string; to: string; benchmarks: Benchmarks };
};

function weekPrompt({ name, week }: ResearchRequest): string {
  if (!week) return `What news moved ${name}'s stock over the past week?`;
  const { split, from, to, benchmarks } = week;
  const sector = benchmarks.sector ? `, ${benchmarks.sector.name.toLowerCase()} explain ${formatPart(split.sector)}` : "";
  return `From the close on ${from} to the close on ${to}, ${name}'s stock moved ${formatPart(split.total)}. A regression on the past year of prices says the market explains ${formatPart(split.market)}${sector}, and the company itself ${formatPart(split.own)}. These figures are exact, and the reader has them on screen: don't repeat or explain them, and quote no other price figures.
Explain the company's own part. Name the dated events between ${from} and ${to} that plausibly caused it, most important first. If you find nothing that would explain it, say so plainly; do not stretch old or general news to fit.`;
}

export function buildPrompt(request: ResearchRequest, today: string): string {
  const { name, symbol, topic, question } = request;
  const task = {
    week: weekPrompt(request),
    business: `Explain what ${name} does and how it makes money: its main lines of business with their rough share of revenue in the latest reported quarter or year, who its main competitors are, and what has changed for it in the past year.`,
    risks: `What are the three or four most serious risks to ${name} over the next year or two? For each, give the specific evidence for it, and what a reader could watch to see it happening.`,
    question: `Answer this question about ${name}: ${question}`,
  }[topic];

  return `Today is ${today}. You are helping someone who is learning to invest understand ${name} (${symbol}).

${task}

Search the web first, and rely only on what you find. Prefer company filings and established news outlets.
Write under 220 words in plain English, explaining any finance term you can't avoid. Start with the answer in one or two sentences. Then use short bullet points with a bold lead-in where they help. Give dates for events and periods for figures. Say when something is uncertain or disputed.
Do not recommend buying, selling or holding, and do not predict the price. No headings, introduction or closing summary.`;
}

export function research(request: ResearchRequest): Promise<Answer> {
  const today = new Date().toLocaleDateString("en-US", { dateStyle: "full", timeZone: "America/New_York" });
  // Tying news to a price move takes care: thinking less was three times faster, but it stretched weak stories to fit
  return ask(buildPrompt(request, today), request.topic === "week" ? "medium" : "low");
}
