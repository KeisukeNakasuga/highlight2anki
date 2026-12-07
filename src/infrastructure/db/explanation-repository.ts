import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { ExplanationStore } from "../../application/ports";
import { CANDIDATE_KINDS, type CandidateKind } from "../../domain/judgment";
import { Db, dbError, findSourceId, query } from "./helpers";
import { archive, candidateJudgments, cardCandidates, sentenceExplanations } from "./schema";

const LABEL = "Explanations";

export const makeExplanationStore = (db: Db): ExplanationStore => ({
  loadExplainable: (source) =>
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
            judgedKind: candidateJudgments.kind,
            judgedVersion: candidateJudgments.candidateVersion,
            explainedVersion: sentenceExplanations.candidateVersion,
          })
          .from(cardCandidates)
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .leftJoin(candidateJudgments, eq(candidateJudgments.candidateId, cardCandidates.id))
          .leftJoin(sentenceExplanations, eq(sentenceExplanations.candidateId, cardCandidates.id))
          .where(eq(archive.sourceId, sourceId)),
      );
      return yield* Effect.forEach(
        rows,
        ({ externalId, version, withdrawnAt, judgedKind, judgedVersion, explainedVersion, ...content }) =>
          Effect.gen(function* () {
            if (judgedKind !== null && !isKind(judgedKind)) {
              return yield* Effect.fail(dbError(`${LABEL}: unknown judgment kind '${judgedKind}' for ${externalId}`));
            }
            return {
              externalId,
              content,
              version,
              withdrawn: withdrawnAt !== null,
              judgment: judgedKind === null || judgedVersion === null ? null : { kind: judgedKind, version: judgedVersion },
              explainedVersion,
            };
          }),
      );
    }),

  save: (source, candidate, explanation, now) =>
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
        translationJa: explanation.translation,
        grammarJa: explanation.grammar,
        model: explanation.model,
        updatedAt: now,
      };
      yield* query(LABEL, () =>
        db
          .insert(sentenceExplanations)
          .values({ candidateId, ...values, createdAt: now })
          .onConflictDoUpdate({ target: sentenceExplanations.candidateId, set: values }),
      );
    }),
});

export const explanationStoreLayer = Layer.effect(
  ExplanationStore,
  Effect.map(Db, (db) => makeExplanationStore(db)),
);

const isKind = (value: string): value is CandidateKind => (CANDIDATE_KINDS as readonly string[]).includes(value);
