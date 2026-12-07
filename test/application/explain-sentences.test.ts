import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { explainSentences } from "../../src/application/explain-sentences";
import { ExplanationStore, SentenceExplainer } from "../../src/application/ports";
import type { ExplainCandidate, Explanation } from "../../src/domain/sentence-explanation";
import type { Failure } from "../../src/shared/failure";
import { failedWith, run, testFailure } from "../effect";

const candidate = (externalId: string, overrides: Partial<ExplainCandidate> = {}): ExplainCandidate => ({
  externalId,
  content: { text: externalId, note: null, title: "Title", authors: "Author", location: 1 },
  version: "t1",
  withdrawn: false,
  judgment: { kind: "sentence", version: "t1" },
  explainedVersion: null,
  ...overrides,
});

// A stand-in explainer that fails for the text "broken".
const explainer: SentenceExplainer = {
  explain: ({ text }) =>
    text === "broken"
      ? Effect.fail<Failure<string>>(testFailure("Claude down"))
      : Effect.succeed({ translation: `ja: ${text}`, grammar: "grammar", model: "claude-opus-5-5" }),
};

// An explanation store holding `candidates` that records each saved explanation.
const fakeExplanations = (...candidates: ExplainCandidate[]) => {
  const saved: [string, string, Explanation, string][] = [];
  const store: ExplanationStore = {
    loadExplainable: () => Effect.succeed(candidates),
    save: (
      _source,
      c,
      explanation,
      now,
    ) => Effect.sync(() => void saved.push([c.externalId, c.version, explanation, now])),
  };
  return { store, saved };
};

const runExplain = (explanations: ExplanationStore, limit: number) =>
  run(
    explainSentences("kindle", limit, "t9").pipe(
      Effect.provideService(SentenceExplainer, explainer),
      Effect.provideService(ExplanationStore, explanations),
    ),
  );

describe("explainSentences", () => {
  test("explains what needs it and saves each explanation against the explained version", async () => {
    const explanations = fakeExplanations(
      candidate("s"),
      candidate("p", { judgment: { kind: "phrase", version: "t1" } }),
      candidate("w", { judgment: { kind: "word", version: "t1" } }),
      candidate("done", { explainedVersion: "t1" }),
    );

    const result = await runExplain(explanations.store, 50);

    expect(result).toEqual(Result.succeed({ explained: 2, waiting: 0 }));
    expect(explanations.saved).toEqual([
      ["p", "t1", { translation: "ja: p", grammar: "grammar", model: "claude-opus-5-5" }, "t9"],
      ["s", "t1", { translation: "ja: s", grammar: "grammar", model: "claude-opus-5-5" }, "t9"],
    ]);
  });

  test("explains at most the limit and reports how many still wait", async () => {
    const explanations = fakeExplanations(candidate("a"), candidate("b"), candidate("c"));

    expect(await runExplain(explanations.store, 2)).toEqual(Result.succeed({ explained: 2, waiting: 1 }));
  });

  test("stops at the first failure, keeping the explanations saved before it", async () => {
    const explanations = fakeExplanations(
      candidate("a", { version: "t1", judgment: { kind: "sentence", version: "t1" } }),
      candidate("broken", { version: "t2", judgment: { kind: "sentence", version: "t2" } }),
      candidate("c", { version: "t3", judgment: { kind: "sentence", version: "t3" } }),
    );

    expect(await runExplain(explanations.store, 50)).toEqual(failedWith("broken; 1 explained before it"));
    expect(explanations.saved.map(([id]) => id)).toEqual(["a"]);
  });
});
