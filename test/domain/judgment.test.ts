import { describe, expect, test } from "bun:test";
import { candidatesToJudge, needsCheck, type JudgeableCandidate, type Judgment } from "../../src/domain/judgment";

const candidate = (externalId: string, overrides: Partial<JudgeableCandidate> = {}): JudgeableCandidate => ({
  externalId,
  content: { text: externalId, note: null, title: "Title", authors: "Author", location: 1 },
  version: "t1",
  withdrawn: false,
  judgedVersion: null,
  ...overrides,
});

const judgment = (confidence: number): Judgment => ({
  kind: "word",
  confidence,
  probabilities: { word: confidence, phrase: 1 - confidence, sentence: 0, skip: 0 },
  model: "jev-1.14.0",
});

describe("candidatesToJudge", () => {
  test("picks candidates never judged or changed since their judgment", () => {
    const picked = candidatesToJudge(
      [
        candidate("new"),
        candidate("changed", { version: "t2", judgedVersion: "t1" }),
        candidate("judged", { judgedVersion: "t1" }),
        candidate("withdrawn", { withdrawn: true }),
      ],
      50,
    );

    expect(picked.map((c) => c.externalId)).toEqual(["new", "changed"]);
  });

  test("takes the oldest first, up to the limit", () => {
    const picked = candidatesToJudge(
      [candidate("c", { version: "t3" }), candidate("a", { version: "t1" }), candidate("b", { version: "t2" })],
      2,
    );

    expect(picked.map((c) => c.externalId)).toEqual(["a", "b"]);
  });
});

describe("needsCheck", () => {
  test("a judgment under 70% confidence needs a check", () => {
    expect(needsCheck(judgment(0.69))).toBe(true);
    expect(needsCheck(judgment(0.7))).toBe(false);
  });
});
