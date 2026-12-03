import { Result } from "effect";
import { failure, type Failure } from "../shared/failure";

// The archive keeps a full copy of every item from every source, and remembers when an
// item disappears from its source instead of forgetting it.

export type SourceName = "kindle" | "readwise";

/** One item copied from a source. */
export type ArchiveItem = Readonly<{
  /** The source's own ID for the item; unique within the source. */
  externalId: string;
  /** JSON text of the item. Compared as text to tell whether the item changed. */
  payload: string;
}>;

export type ArchivedItem = ArchiveItem &
  Readonly<{
    /** When a sync first found the item gone from its source; null while it is still there. */
    deletedAt: string | null;
  }>;

/** Every item a source has right now. Anything archived but missing from it counts as deleted. */
export type ArchiveSnapshot = Readonly<{
  source: SourceName;
  items: readonly ArchiveItem[];
}>;

/**
 * Only a complete fetch may become a snapshot. An empty one is refused: far more likely a broken
 * fetch than a source that really lost everything, and accepting it would mark every item deleted.
 */
export const archiveSnapshot = (
  source: SourceName,
  items: readonly ArchiveItem[],
): Result.Result<ArchiveSnapshot, EmptySnapshot> =>
  items.length === 0
    ? Result.fail(emptySnapshot(`Archive: refusing an empty ${source} snapshot; every archived item would be marked deleted`))
    : Result.succeed({ source, items });

export type EmptySnapshot = Failure<"EmptySnapshot">;
const emptySnapshot = failure("EmptySnapshot");

export type ArchiveChanges = Readonly<{
  source: SourceName;
  /** New to the archive. */
  added: readonly ArchiveItem[];
  /** Archived before, and either its payload changed or it had been marked deleted and is back. */
  changed: readonly ArchiveItem[];
  /** Archived before and still the same: only the time it was last seen moves. */
  unchanged: readonly string[];
  /** Archived, not yet marked deleted, and missing from the snapshot. */
  deleted: readonly string[];
}>;

export const diffSnapshot = (archived: readonly ArchivedItem[], snapshot: ArchiveSnapshot): ArchiveChanges => {
  const byId = new Map(archived.map((item) => [item.externalId, item]));
  const inSnapshot = new Set(snapshot.items.map((item) => item.externalId));
  const isUnchanged = (item: ArchiveItem, before: ArchivedItem) =>
    before.payload === item.payload && before.deletedAt === null;

  return {
    source: snapshot.source,
    added: snapshot.items.filter((item) => !byId.has(item.externalId)),
    changed: snapshot.items.filter((item) => {
      const before = byId.get(item.externalId);
      return before !== undefined && !isUnchanged(item, before);
    }),
    unchanged: snapshot.items
      .filter((item) => {
        const before = byId.get(item.externalId);
        return before !== undefined && isUnchanged(item, before);
      })
      .map((item) => item.externalId),
    deleted: archived
      .filter((item) => item.deletedAt === null && !inSnapshot.has(item.externalId))
      .map((item) => item.externalId),
  };
};
