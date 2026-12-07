import { describe, expect, test } from "bun:test";
import { candidatesToExplain, type ExplainCandidate } from "../../src/domain/sentence-explanation";

const candidate = (externalId: string, overrides: Partial<ExplainCandidate> = {}): ExplainCandidate => ({
  externalId,
  content: { text: externalId, note: null, title: "Title", authors: "Author", location: 1 },
  version: "t1",
  withdrawn: false,
  judgment: { kind: "sentence", version: "t1" },
  explainedVersion: null,
  ...overrides,
});

describe("candidatesToExplain", () => {
  test("picks sentences and phrases judged for their current version that were never explained or changed since", () => {
    const picked = candidatesToExplain([
      candidate("new"),
      candidate("phrase", { judgment: { kind: "phrase", version: "t1" } }),
      candidate("changed", { version: "t2", judgment: { kind: "sentence", version: "t2" }, explainedVersion: "t1" }),
      candidate("done", { explainedVersion: "t1" }),
      candidate("word", { judgment: { kind: "word", version: "t1" } }),
      candidate("skip", { judgment: { kind: "skip", version: "t1" } }),
      candidate("unjudged", { judgment: null }),
      candidate("judged-before-change", { version: "t2", judgment: { kind: "sentence", version: "t1" } }),
      candidate("withdrawn", { withdrawn: true }),
    ]);

    expect(picked.map((c) => c.externalId)).toEqual(["new", "phrase", "changed"]);
  });

  test("takes the oldest first", () => {
    const picked = candidatesToExplain([
      candidate("b", { version: "t2", judgment: { kind: "sentence", version: "t2" } }),
      candidate("c"),
      candidate("a"),
    ]);

    expect(picked.map((c) => c.externalId)).toEqual(["a", "c", "b"]);
  });
});
