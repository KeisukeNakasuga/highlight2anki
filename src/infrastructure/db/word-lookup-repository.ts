import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { WordLookupStore } from "../../application/ports";
import { CANDIDATE_KINDS, type CandidateKind } from "../../domain/judgment";
import type { WordLookup } from "../../domain/word-lookup";
import { Db, dbError, findSourceId, query } from "./helpers";
import { archive, candidateJudgments, cardCandidates, wordLookups } from "./schema";

const LABEL = "Word lookups";

export const makeWordLookupStore = (db: Db): WordLookupStore => ({
  loadLookupable: (source) =>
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
            lookedUpVersion: wordLookups.candidateVersion,
          })
          .from(cardCandidates)
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .leftJoin(candidateJudgments, eq(candidateJudgments.candidateId, cardCandidates.id))
          .leftJoin(wordLookups, eq(wordLookups.candidateId, cardCandidates.id))
          .where(eq(archive.sourceId, sourceId)),
      );
      return yield* Effect.forEach(
        rows,
        ({ externalId, version, withdrawnAt, judgedKind, judgedVersion, lookedUpVersion, ...content }) =>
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
              lookedUpVersion,
            };
          }),
      );
    }),

  save: (source, candidate, lookup, now) =>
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

      const values = { candidateVersion: candidate.version, ...lookupColumns(lookup), updatedAt: now };
      yield* query(LABEL, () =>
        db
          .insert(wordLookups)
          .values({ candidateId, ...values, createdAt: now })
          .onConflictDoUpdate({ target: wordLookups.candidateId, set: values }),
      );
    }),
});

export const wordLookupStoreLayer = Layer.effect(
  WordLookupStore,
  Effect.map(Db, (db) => makeWordLookupStore(db)),
);

// A not-found lookup clears every sense column, so nothing of an earlier found lookup survives it.
const lookupColumns = (lookup: WordLookup): Readonly<{
  status: string;
  partOfSpeech: string | null;
  definition: string | null;
  senseConfidence: number | null;
  example: string | null;
  exampleOrigin: string | null;
  sentenceJa: string | null;
  glossJa: string | null;
  dictionarySource: string | null;
  models: string | null;
}> => {
  switch (lookup.status) {
    case "found":
      return {
        status: lookup.status,
        partOfSpeech: lookup.sense.partOfSpeech,
        definition: lookup.sense.definition,
        senseConfidence: lookup.senseConfidence,
        example: lookup.example.text,
        exampleOrigin: lookup.example.origin,
        sentenceJa: lookup.translation.sentence,
        glossJa: lookup.translation.gloss,
        dictionarySource: JSON.stringify(lookup.dictionarySource),
        models: JSON.stringify(lookup.models),
      };
    case "notFound":
      return {
        status: lookup.status,
        partOfSpeech: null,
        definition: null,
        senseConfidence: null,
        example: null,
        exampleOrigin: null,
        sentenceJa: null,
        glossJa: null,
        dictionarySource: null,
        models: null,
      };
  }
};

export type LookupColumns = ReturnType<typeof lookupColumns>;

/**
 * A stored lookup as the domain has it; null when the columns do not make one. The sense's examples
 * are not stored, so they come back empty.
 */
export const lookupFromColumns = (columns: LookupColumns): WordLookup | null => {
  if (columns.status === "notFound") return { status: "notFound" };
  const { partOfSpeech, definition, senseConfidence, example, exampleOrigin, sentenceJa, glossJa } = columns;
  const dictionarySource = parseJson(columns.dictionarySource);
  const models = parseJson(columns.models);
  if (
    columns.status !== "found" ||
    partOfSpeech === null ||
    definition === null ||
    senseConfidence === null ||
    example === null ||
    sentenceJa === null ||
    glossJa === null ||
    !isStrings(dictionarySource) ||
    !isStringRecord(models) ||
    models.translation === undefined
  ) {
    return null;
  }
  const exampleModel = models.example;
  if (exampleOrigin !== "dictionary" && (exampleOrigin !== "generated" || exampleModel === undefined)) return null;
  return {
    status: "found",
    sense: { partOfSpeech, definition, examples: [] },
    senseConfidence,
    example:
      exampleOrigin === "generated" && exampleModel !== undefined
        ? { origin: "generated", text: example, model: exampleModel }
        : { origin: "dictionary", text: example },
    translation: { sentence: sentenceJa, gloss: glossJa, model: models.translation },
    dictionarySource,
    models,
  };
};

const parseJson = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const isStrings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isStringRecord = (value: unknown): value is Readonly<Record<string, string>> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((item) => typeof item === "string");

const isKind = (value: string): value is CandidateKind => (CANDIDATE_KINDS as readonly string[]).includes(value);
