import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { judgeCandidates } from "../../src/application/judge-candidates";
import { Judge, JudgmentStore } from "../../src/application/ports";
import type { CandidateKind, JudgeableCandidate, Judgment } from "../../src/domain/judgment";
import type { Failure } from "../../src/shared/failure";
import { failedWith, run, testFailure } from "../effect";

const candidate = (externalId: string, overrides: Partial<JudgeableCandidate> = {}): JudgeableCandidate => ({
  externalId,
  content: { text: externalId, note: null, title: "Title", authors: "Author", location: 1 },
  version: "t1",
  withdrawn: false,
  judgedVersion: null,
  ...overrides,
});

const judgment = (kind: CandidateKind, confidence: number): Judgment => ({
  kind,
  confidence,
  probabilities: { word: 0.25, phrase: 0.25, sentence: 0.25, skip: 0.25 },
  model: "jev-1.14.0",
});

// A stand-in judge: the candidate's text names the judgment it gets.
const answers: Record<string, Judgment> = {
  w: judgment("word", 0.9),
  p: judgment("phrase", 0.6),
  s: judgment("sentence", 0.8),
  x: judgment("skip", 0.95),
};
const judge: Judge = {
  judge: (content) => {
    const answer = answers[content.text];
    return answer ? Effect.succeed(answer) : Effect.fail<Failure<string>>(testFailure(`no answer for ${content.text}`));
  },
};

// A judgment store holding `candidates` that records each saved judgment.
const fakeJudgments = (...candidates: JudgeableCandidate[]) => {
  const saved: [string, string, Judgment, string][] = [];
  const store: JudgmentStore = {
    loadJudgeable: () => Effect.succeed(candidates),
    save: (
      _source,
      c,
      j,
      now,
    ) => Effect.sync(() => void saved.push([c.externalId, c.version, j, now])),
  };
  return { store, saved };
};

const runJudge = (judgments: JudgmentStore, limit: number, now: string) =>
  run(
    judgeCandidates("kindle", limit, now).pipe(
      Effect.provideService(Judge, judge),
      Effect.provideService(JudgmentStore, judgments),
    ),
  );

describe("judgeCandidates", () => {
  test("judges what needs it, saves each judgment against the judged version, and counts the results", async () => {
    const judgments = fakeJudgments(
      candidate("w"),
      candidate("p"),
      candidate("s", { version: "t2", judgedVersion: "t1" }),
      candidate("x"),
      candidate("done", { judgedVersion: "t1" }),
    );

    const result = await runJudge(judgments.store, 50, "t3");

    expect(result).toEqual(
      Result.succeed({ judged: 4, byKind: { word: 1, phrase: 1, sentence: 1, skip: 1 }, needsCheck: 1, waiting: 0 }),
    );
    expect(judgments.saved.map(([id, version]) => [id, version])).toEqual([
      ["p", "t1"],
      ["w", "t1"],
      ["x", "t1"],
      ["s", "t2"],
    ]);
    expect(judgments.saved.every(([, , , now]) => now === "t3")).toBe(true);
  });

  test("judges at most the limit and reports how many still wait", async () => {
    const judgments = fakeJudgments(candidate("w"), candidate("p"), candidate("s"));

    const result = await runJudge(judgments.store, 2, "t3");

    expect(result).toEqual(Result.succeed(expect.objectContaining({ judged: 2, waiting: 1 })));
    expect(judgments.saved).toHaveLength(2);
  });

  test("stops at the first failed judgment, keeping the ones saved before it", async () => {
    const judgments = fakeJudgments(
      candidate("w", { version: "t1" }),
      candidate("broken", { version: "t2" }),
      candidate("s", { version: "t3" }),
    );

    const result = await runJudge(judgments.store, 50, "t4");

    expect(result).toEqual(failedWith("broken; 1 judged before it"));
    expect(judgments.saved.map(([id]) => id)).toEqual(["w"]);
  });
});
