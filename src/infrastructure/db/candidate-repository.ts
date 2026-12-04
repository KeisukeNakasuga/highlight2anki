import { and, eq, inArray } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { CandidateStore } from "../../application/ports";
import type { CandidateContent } from "../../domain/card-candidate";
import { chunks, Db, dbError, findSourceId, query, transaction, type DbError, type Tx } from "./helpers";
import { archive, cardCandidates } from "./schema";

const LABEL = "Card candidates";

export const makeCandidateStore = (db: Db): CandidateStore => ({
  load: (source) =>
    Effect.gen(function* () {
      const sourceId = yield* findSourceId(LABEL, db, source);
      const rows = yield* query(LABEL, () =>
        db
          .select({
            externalId: archive.externalId,
            text: cardCandidates.text,
            note: cardCandidates.note,
            title: cardCandidates.title,
            authors: cardCandidates.authors,
            location: cardCandidates.location,
            withdrawnAt: cardCandidates.withdrawnAt,
          })
          .from(cardCandidates)
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .where(eq(archive.sourceId, sourceId)),
      );
      return rows.map(({ externalId, withdrawnAt, ...content }) => ({ externalId, content, withdrawnAt }));
    }),

  applyChanges: (changes, now) =>
    transaction(LABEL, db, (tx) =>
      Effect.gen(function* () {
        const sourceId = yield* findSourceId(LABEL, tx, changes.source);

        const externalIds = [
          ...changes.created.map((c) => c.externalId),
          ...changes.updated.map((c) => c.externalId),
          ...changes.withdrawn,
        ];
        const archiveIds = yield* findArchiveIds(tx, sourceId, externalIds);
        const missing = externalIds.filter((id) => !archiveIds.has(id));
        if (missing.length > 0) {
          return yield* Effect.fail(dbError(`${LABEL}: ${missing.length} item(s) not in the archive, e.g. ${missing[0]}`));
        }
        const archiveIdOf = (externalId: string) => archiveIds.get(externalId)!;

        yield* Effect.forEach(
          chunks(changes.created),
          (chunk) =>
            query(LABEL, () =>
              tx.insert(cardCandidates).values(
                chunk.map(({ externalId, content }) => ({
                  archiveId: archiveIdOf(externalId),
                  ...columns(content),
                  createdAt: now,
                  updatedAt: now,
                })),
              ),
            ),
          { discard: true },
        );
        yield* Effect.forEach(
          changes.updated,
          ({ externalId, content }) =>
            query(LABEL, () =>
              tx
                .update(cardCandidates)
                .set({ ...columns(content), withdrawnAt: null, updatedAt: now })
                .where(eq(cardCandidates.archiveId, archiveIdOf(externalId))),
            ),
          { discard: true },
        );
        yield* Effect.forEach(
          chunks(changes.withdrawn),
          (ids) =>
            query(LABEL, () =>
              tx
                .update(cardCandidates)
                .set({ withdrawnAt: now, updatedAt: now })
                .where(inArray(cardCandidates.archiveId, ids.map(archiveIdOf))),
            ),
          { discard: true },
        );
      }),
    ),
});

export const candidateStoreLayer = Layer.effect(
  CandidateStore,
  Effect.map(Db, (db) => makeCandidateStore(db)),
);

const columns = ({ text, note, title, authors, location }: CandidateContent) => ({ text, note, title, authors, location });

const findArchiveIds = (
  tx: Tx,
  sourceId: number,
  externalIds: readonly string[],
): Effect.Effect<ReadonlyMap<string, number>, DbError> =>
  Effect.gen(function* () {
    const rows = yield* Effect.forEach(chunks(externalIds), (ids) =>
      query(LABEL, () =>
        tx
          .select({ id: archive.id, externalId: archive.externalId })
          .from(archive)
          .where(and(eq(archive.sourceId, sourceId), inArray(archive.externalId, [...ids]))),
      ),
    );
    return new Map(rows.flat().map((row) => [row.externalId, row.id]));
  });
