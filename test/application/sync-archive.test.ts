import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { ArchiveStore, SourceItems } from "../../src/application/ports";
import { syncArchive } from "../../src/application/sync-archive";
import type { ArchiveChanges, ArchivedItem, ArchiveItem } from "../../src/domain/archive";
import type { Failure } from "../../src/shared/failure";
import { failedWith, run, testFailure } from "../effect";

const fetched = (...items: ArchiveItem[]): SourceItems => ({ fetchItems: () => Effect.succeed(items) });

// An archive holding `items` that records what is applied to it.
const fakeArchive = (...items: ArchivedItem[]) => {
  const applied: [ArchiveChanges, string][] = [];
  const store: ArchiveStore = {
    load: () => Effect.succeed(items),
    applyChanges: (
      changes,
      now,
    ) => Effect.sync(() => void applied.push([changes, now])),
  };
  return { store, applied };
};

const runSync = (sourceItems: SourceItems, archive: ArchiveStore) =>
  run(
    syncArchive("kindle", "t1").pipe(
      Effect.provideService(SourceItems, sourceItems),
      Effect.provideService(ArchiveStore, archive),
    ),
  );

describe("syncArchive", () => {
  test("applies the difference between the source and the archive, stamped with the given time", async () => {
    const archive = fakeArchive(
      { externalId: "a", payload: "1", deletedAt: null },
      { externalId: "c", payload: "3", deletedAt: null },
    );

    const result = await runSync(
      fetched({ externalId: "a", payload: "1" }, { externalId: "b", payload: "2" }),
      archive.store,
    );

    expect(result).toEqual(Result.succeed({ added: 1, changed: 0, unchanged: 1, deleted: 1 }));
    expect(archive.applied).toEqual([
      [{ source: "kindle", added: [{ externalId: "b", payload: "2" }], changed: [], unchanged: ["a"], deleted: ["c"] }, "t1"],
    ]);
  });

  test("writes nothing when the fetch fails", async () => {
    const archive = fakeArchive();
    const failing: SourceItems = {
      fetchItems: () => Effect.fail<Failure<string>>(testFailure("cookie expired")),
    };

    const result = await runSync(failing, archive.store);

    expect(result).toEqual(failedWith("cookie expired"));
    expect(archive.applied).toEqual([]);
  });

  test("writes nothing when the fetch comes back empty", async () => {
    const archive = fakeArchive({ externalId: "a", payload: "1", deletedAt: null });

    const result = await runSync(fetched(), archive.store);

    expect(Result.isFailure(result)).toBe(true);
    expect(archive.applied).toEqual([]);
  });
});
