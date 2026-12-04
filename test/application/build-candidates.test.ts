import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { buildCandidates } from "../../src/application/build-candidates";
import { ArchiveStore, CandidateStore, type ToCandidateContent } from "../../src/application/ports";
import type { ArchivedItem } from "../../src/domain/archive";
import type { CandidateChanges, CandidateContent, StoredCandidate } from "../../src/domain/card-candidate";
import { failedWith, run, testFailure } from "../effect";

const content = (text: string): CandidateContent => ({ text, note: null, title: "Title", authors: "Author", location: 1 });

// A stand-in adapter: the payload is the text, and "skip" marks an item not meant for study.
const toContent: ToCandidateContent = (payload) => Result.succeed(payload === "skip" ? null : content(payload));

const archivedAs = (...items: ArchivedItem[]): ArchiveStore => ({
  load: () => Effect.succeed(items),
  applyChanges: () => Effect.die("buildCandidates must not write to the archive"),
});

// Candidates holding `candidates` that record what is applied to them.
const fakeCandidates = (...candidates: StoredCandidate[]) => {
  const applied: [CandidateChanges, string][] = [];
  const store: CandidateStore = {
    load: () => Effect.succeed(candidates),
    applyChanges: (
      changes,
      now,
    ) => Effect.sync(() => void applied.push([changes, now])),
  };
  return { store, applied };
};

const runBuild = (adapter: ToCandidateContent, archive: ArchiveStore, candidates: CandidateStore) =>
  run(
    buildCandidates(adapter, "kindle", "t1").pipe(
      Effect.provideService(ArchiveStore, archive),
      Effect.provideService(CandidateStore, candidates),
    ),
  );

describe("buildCandidates", () => {
  test("applies the difference between the archive and the stored candidates, stamped with the given time", async () => {
    const candidates = fakeCandidates(
      { externalId: "edited", content: content("before"), withdrawnAt: null },
      { externalId: "recolored", content: content("x"), withdrawnAt: null },
      { externalId: "deleted", content: content("gone"), withdrawnAt: null },
    );

    const result = await runBuild(
      toContent,
      archivedAs(
        { externalId: "new", payload: "word", deletedAt: null },
        { externalId: "edited", payload: "after", deletedAt: null },
        { externalId: "recolored", payload: "skip", deletedAt: null },
        { externalId: "deleted", payload: "gone", deletedAt: "t0" },
      ),
      candidates.store,
    );

    expect(result).toEqual(Result.succeed({ created: 1, updated: 1, withdrawn: 2 }));
    expect(candidates.applied).toEqual([
      [
        {
          source: "kindle",
          created: [{ externalId: "new", content: content("word") }],
          updated: [{ externalId: "edited", content: content("after") }],
          withdrawn: ["recolored", "deleted"],
        },
        "t1",
      ],
    ]);
  });

  test("writes nothing when the adapter cannot read a payload", async () => {
    const candidates = fakeCandidates();

    const result = await runBuild(
      () => Result.fail(testFailure("unexpected payload")),
      archivedAs({ externalId: "a", payload: "broken", deletedAt: null }),
      candidates.store,
    );

    expect(result).toEqual(failedWith("unexpected payload"));
    expect(candidates.applied).toEqual([]);
  });
});
