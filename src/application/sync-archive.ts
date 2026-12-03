import { Effect } from "effect";
import { archiveSnapshot, diffSnapshot, type ArchiveChanges, type SourceName } from "../domain/archive";
import type { Failure } from "../shared/failure";
import { ArchiveStore, SourceItems } from "./ports";

export type SyncSummary = Readonly<{
  added: number;
  changed: number;
  unchanged: number;
  deleted: number;
}>;

/** Copies everything a source has into the archive, and records what disappeared from it. */
export const syncArchive = (
  source: SourceName,
  now: string,
): Effect.Effect<SyncSummary, Failure<string>, SourceItems | ArchiveStore> =>
  Effect.gen(function* () {
    const sourceItems = yield* SourceItems;
    const archive = yield* ArchiveStore;

    const items = yield* sourceItems.fetchItems();
    const snapshot = yield* Effect.fromResult(archiveSnapshot(source, items));
    const archived = yield* archive.load(source);
    const changes = diffSnapshot(archived, snapshot);
    yield* archive.applyChanges(changes, now);
    return summarize(changes);
  });

const summarize = (changes: ArchiveChanges): SyncSummary => ({
  added: changes.added.length,
  changed: changes.changed.length,
  unchanged: changes.unchanged.length,
  deleted: changes.deleted.length,
});
