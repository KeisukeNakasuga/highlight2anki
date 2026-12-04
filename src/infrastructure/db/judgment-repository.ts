import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { JudgmentStore } from "../../application/ports";
import { Db, dbError, findSourceId, query } from "./helpers";
import { archive, candidateJudgments, cardCandidates } from "./schema";

const LABEL = "Judgments";

export const makeJudgmentStore = (db: Db): JudgmentStore => ({
  loadJudgeable: (source) =>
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
            version: cardCandidates.updatedAt,
            withdrawnAt: cardCandidates.withdrawnAt,
            judgedVersion: candidateJudgments.candidateVersion,
          })
          .from(cardCandidates)
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .leftJoin(candidateJudgments, eq(candidateJudgments.candidateId, cardCandidates.id))
          .where(eq(archive.sourceId, sourceId)),
      );
      return rows.map(({ externalId, version, withdrawnAt, judgedVersion, ...content }) => ({
        externalId,
        content,
        version,
        withdrawn: withdrawnAt !== null,
        judgedVersion,
      }));
    }),

  save: (source, candidate, judgment, now) =>
    Effect.gen(function* () {
      const sourceId = yield* findSourceId(LABEL, db, source);
      const rows = yield* query(LABEL, () =>
        db
          .select({ id: cardCandidates.id })
          .from(cardCandidates)
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .where(and(eq(archive.sourceId, sourceId), eq(archive.externalId, candidate.externalId))),
      );
      const candidateId = rows[0]?.id;
      if (candidateId === undefined) {
        return yield* Effect.fail(dbError(`${LABEL}: no candidate for ${candidate.externalId}`));
      }

      const values = {
        candidateVersion: candidate.version,
        kind: judgment.kind,
        confidence: judgment.confidence,
        probabilities: JSON.stringify(judgment.probabilities),
        model: judgment.model,
        updatedAt: now,
      };
      yield* query(LABEL, () =>
        db
          .insert(candidateJudgments)
          .values({ candidateId, ...values, createdAt: now })
          .onConflictDoUpdate({ target: candidateJudgments.candidateId, set: values }),
      );
    }),
});

export const judgmentStoreLayer = Layer.effect(
  JudgmentStore,
  Effect.map(Db, (db) => makeJudgmentStore(db)),
);
