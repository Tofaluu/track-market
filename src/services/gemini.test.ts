import { expect, it } from "vitest";
import { buildPrompt, withCitations } from "./gemini";

const page = (title: string) => ({ web: { title, uri: `https://example.com/${title}` } });

it("marks each claim with its pages, numbered in the order they're cited", () => {
  const text = "Sales rose. Costs fell.";
  const answer = withCitations(text, {
    groundingChunks: [page("a"), page("b"), page("unused")],
    groundingSupports: [
      { segment: { endIndex: 23 }, groundingChunkIndices: [0, 1] },
      { segment: { endIndex: 11 }, groundingChunkIndices: [1] },
    ],
  });
  expect(answer.text).toBe("Sales rose.[1] Costs fell.[1][2]");
  expect(answer.sources.map((source) => source.title)).toEqual(["b", "a"]);
});

it("puts marks in the right place after characters longer than one byte", () => {
  const text = "Nestlé’s sales rose. Then fell.";
  const endIndex = new TextEncoder().encode("Nestlé’s sales rose.").length;
  const answer = withCitations(text, { groundingChunks: [page("a")], groundingSupports: [{ segment: { endIndex }, groundingChunkIndices: [0] }] });
  expect(answer.text).toBe("Nestlé’s sales rose.[1] Then fell.");
});

it("leaves an answer without sources as it is", () => {
  expect(withCitations("Nothing found.", undefined)).toEqual({ text: "Nothing found.", sources: [] });
});

it("asks only about the company's own part of the week", () => {
  const prompt = buildPrompt(
    {
      symbol: "NVDA", name: "NVIDIA", topic: "week",
      week: {
        split: { total: -0.05, market: -0.01, sector: -0.01, own: -0.03 }, from: "2026-12-15", to: "2026-12-22",
        benchmarks: { market: { symbol: "SPY", name: "The US market" }, sector: { symbol: "SMH", name: "Chip stocks" } },
      },
    },
    "Tuesday",
  );
  expect(prompt).toContain("chip stocks explain −1.0%");
  expect(prompt).toContain("the company itself −3.0%");
});
