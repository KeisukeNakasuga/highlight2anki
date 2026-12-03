import { and, eq, inArray, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { ArchiveStore } from "../../application/ports";
import { chunks, Db, findSourceId, query, transaction } from "./helpers";
import { archive } from "./schema";

const LABEL = "Archive";

export const makeArchiveStore = (db: Db): ArchiveStore => ({
  load: (source) =>
    Effect.gen(function* () {
      const sourceId = yield* findSourceId(LABEL, db, source);
      return yield* query(LABEL, () =>
        db
          .select({ externalId: archive.externalId, payload: archive.payload, deletedAt: archive.deletedAt })
          .from(archive)
          .where(eq(archive.sourceId, sourceId)),
      );
    }),

  applyChanges: (changes, now) =>
    transaction(LABEL, db, (tx) =>
      Effect.gen(function* () {
        const sourceId = yield* findSourceId(LABEL, tx, changes.source);
        const inSource = (externalIds: readonly string[]) =>
          and(eq(archive.sourceId, sourceId), inArray(archive.externalId, [...externalIds]));

        // Added and changed items are written the same way; changed ones also lose any deleted mark.
        yield* Effect.forEach(
          chunks([...changes.added, ...changes.changed]),
          (chunk) =>
            query(LABEL, () =>
              tx
                .insert(archive)
                .values(chunk.map((item) => ({ sourceId, ...item, fetchedAt: now, createdAt: now, updatedAt: now })))
                .onConflictDoUpdate({
                  target: [archive.sourceId, archive.externalId],
                  set: { payload: sql`excluded.payload`, fetchedAt: now, updatedAt: now, deletedAt: null },
                }),
            ),
          { discard: true },
        );
        yield* Effect.forEach(
          chunks(changes.unchanged),
          (ids) => query(LABEL, () => tx.update(archive).set({ fetchedAt: now }).where(inSource(ids))),
          { discard: true },
        );
        yield* Effect.forEach(
          chunks(changes.deleted),
          (ids) => query(LABEL, () => tx.update(archive).set({ deletedAt: now, updatedAt: now }).where(inSource(ids))),
          { discard: true },
        );
      }),
    ),
});

export const archiveStoreLayer = Layer.effect(
  ArchiveStore,
  Effect.map(Db, (db) => makeArchiveStore(db)),
);
