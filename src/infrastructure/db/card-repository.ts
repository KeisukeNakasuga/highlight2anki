import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { CardStore } from "../../application/ports";
import {
  NOTE_TYPES,
  SUSPEND_REASONS,
  type CardMaterial,
  type NoteType,
  type RegisteredNote,
  type SuspendReason,
} from "../../domain/anki-note";
import { CANDIDATE_KINDS, type CandidateKind } from "../../domain/judgment";
import { Db, dbError, findSourceId, query, type DbError } from "./helpers";
import {
  ankiNotes,
  archive,
  candidateJudgments,
  cardCandidates,
  sentenceExplanations,
  wordLookups,
} from "./schema";
import { lookupFromColumns } from "./word-lookup-repository";

const LABEL = "Cards";

export const makeCardStore = (db: Db): CardStore => ({
  loadMaterials: (source) =>
    Effect.gen(function* () {
      const sourceId = yield* findSourceId(LABEL, db, source);
      const rows = yield* query(LABEL, () =>
        db
          .select({
            candidateId: cardCandidates.id,
            externalId: archive.externalId,
            text: cardCandidates.text,
            note: cardCandidates.note,
            title: cardCandidates.title,
            authors: cardCandidates.authors,
            location: cardCandidates.location,
            version: cardCandidates.updatedAt,
            withdrawnAt: cardCandidates.withdrawnAt,
            deletedAt: archive.deletedAt,
            judgedKind: candidateJudgments.kind,
            judgedConfidence: candidateJudgments.confidence,
            judgedVersion: candidateJudgments.candidateVersion,
            lookedUpVersion: wordLookups.candidateVersion,
            lookupStatus: wordLookups.status,
            partOfSpeech: wordLookups.partOfSpeech,
            definition: wordLookups.definition,
            senseConfidence: wordLookups.senseConfidence,
            example: wordLookups.example,
            exampleOrigin: wordLookups.exampleOrigin,
            sentenceJa: wordLookups.sentenceJa,
            glossJa: wordLookups.glossJa,
            dictionarySource: wordLookups.dictionarySource,
            models: wordLookups.models,
            explainedVersion: sentenceExplanations.candidateVersion,
            translationJa: sentenceExplanations.translationJa,
            grammarJa: sentenceExplanations.grammarJa,
            explanationModel: sentenceExplanations.model,
          })
          .from(cardCandidates)
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .leftJoin(candidateJudgments, eq(candidateJudgments.candidateId, cardCandidates.id))
          .leftJoin(wordLookups, eq(wordLookups.candidateId, cardCandidates.id))
          .leftJoin(sentenceExplanations, eq(sentenceExplanations.candidateId, cardCandidates.id))
          .where(eq(archive.sourceId, sourceId)),
      );
      const noteRows = yield* query(LABEL, () =>
        db
          .select({
            candidateId: ankiNotes.candidateId,
            noteId: ankiNotes.noteId,
            noteType: ankiNotes.noteType,
            rendered: ankiNotes.rendered,
            status: ankiNotes.status,
            suspendReason: ankiNotes.suspendReason,
          })
          .from(ankiNotes)
          .innerJoin(cardCandidates, eq(ankiNotes.candidateId, cardCandidates.id))
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .where(eq(archive.sourceId, sourceId)),
      );
      const notes = yield* Effect.forEach(noteRows, (row) =>
        Effect.map(registeredNote(row), (registered) => [row.candidateId, registered] as const),
      );

      return yield* Effect.forEach(rows, (row) => material(row, notes));
    }),

  saveNote: (source, externalId, note, now) =>
    Effect.gen(function* () {
      const sourceId = yield* findSourceId(LABEL, db, source);
      const rows = yield* query(LABEL, () =>
        db
          .select({ id: cardCandidates.id })
          .from(cardCandidates)
          .innerJoin(archive, eq(cardCandidates.archiveId, archive.id))
          .where(and(eq(archive.sourceId, sourceId), eq(archive.externalId, externalId))),
      );
      const candidateId = rows[0]?.id;
      if (candidateId === undefined) return yield* Effect.fail(dbError(`${LABEL}: no candidate for ${externalId}`));

      const values = {
        candidateId,
        noteType: note.type,
        rendered: note.rendered,
        status: note.state.status,
        suspendReason: note.state.status === "suspended" ? note.state.reason : null,
        updatedAt: now,
      };
      yield* query(LABEL, () =>
        db
          .insert(ankiNotes)
          .values({ noteId: note.noteId, ...values, createdAt: now })
          .onConflictDoUpdate({ target: ankiNotes.noteId, set: values }),
      );
    }),
});

export const cardStoreLayer = Layer.effect(
  CardStore,
  Effect.map(Db, (db) => makeCardStore(db)),
);

type MaterialRow = Readonly<{
  candidateId: number;
  externalId: string;
  text: string;
  note: string | null;
  title: string;
  authors: string;
  location: number | null;
  version: string;
  withdrawnAt: string | null;
  deletedAt: string | null;
  judgedKind: string | null;
  judgedConfidence: number | null;
  judgedVersion: string | null;
  lookedUpVersion: string | null;
  lookupStatus: string | null;
  partOfSpeech: string | null;
  definition: string | null;
  senseConfidence: number | null;
  example: string | null;
  exampleOrigin: string | null;
  sentenceJa: string | null;
  glossJa: string | null;
  dictionarySource: string | null;
  models: string | null;
  explainedVersion: string | null;
  translationJa: string | null;
  grammarJa: string | null;
  explanationModel: string | null;
}>;

const material = (
  row: MaterialRow,
  notes: readonly (readonly [number, RegisteredNote])[],
): Effect.Effect<CardMaterial, DbError> =>
  Effect.gen(function* () {
    const { externalId, text, note, title, authors, location, version } = row;
    const corrupt = (what: string) => Effect.fail(dbError(`${LABEL}: ${what} for ${externalId}`));

    if (row.judgedKind !== null && !isKind(row.judgedKind)) {
      return yield* corrupt(`unknown judgment kind '${row.judgedKind}'`);
    }
    const judgment =
      row.judgedKind === null || row.judgedConfidence === null || row.judgedVersion === null
        ? null
        : { kind: row.judgedKind, confidence: row.judgedConfidence, version: row.judgedVersion };

    const lookup = row.lookupStatus === null || row.lookedUpVersion === null ? null : lookupFromColumns({ ...row, status: row.lookupStatus });
    if (row.lookupStatus !== null && lookup === null) return yield* corrupt("unreadable word lookup");

    const explanation =
      row.explainedVersion === null || row.translationJa === null || row.grammarJa === null || row.explanationModel === null
        ? null
        : {
            version: row.explainedVersion,
            explanation: { translation: row.translationJa, grammar: row.grammarJa, model: row.explanationModel },
          };

    return {
      externalId,
      content: { text, note, title, authors, location },
      version,
      withdrawal: row.withdrawnAt === null ? null : row.deletedAt === null ? "noLongerQualifies" : "deletedFromSource",
      judgment,
      lookup: lookup === null || row.lookedUpVersion === null ? null : { version: row.lookedUpVersion, lookup },
      explanation,
      notes: notes.flatMap(([candidateId, registered]) => (candidateId === row.candidateId ? [registered] : [])),
    };
  });

const registeredNote = (
  row: Readonly<{ noteId: string; noteType: string; rendered: string; status: string; suspendReason: string | null }>,
): Effect.Effect<RegisteredNote, DbError> => {
  const { noteId, noteType, rendered, status, suspendReason } = row;
  if (!isNoteType(noteType)) return Effect.fail(dbError(`${LABEL}: unknown note type '${noteType}' for note ${noteId}`));
  switch (status) {
    case "active":
    case "deletedInAnki":
      return Effect.succeed({ noteId, type: noteType, rendered, state: { status } });
    case "suspended":
      return suspendReason !== null && isSuspendReason(suspendReason)
        ? Effect.succeed({ noteId, type: noteType, rendered, state: { status, reason: suspendReason } })
        : Effect.fail(dbError(`${LABEL}: unknown suspend reason '${suspendReason}' for note ${noteId}`));
    default:
      return Effect.fail(dbError(`${LABEL}: unknown status '${status}' for note ${noteId}`));
  }
};

const isKind = (value: string): value is CandidateKind => (CANDIDATE_KINDS as readonly string[]).includes(value);
const isNoteType = (value: string): value is NoteType => (NOTE_TYPES as readonly string[]).includes(value);
const isSuspendReason = (value: string): value is SuspendReason => (SUSPEND_REASONS as readonly string[]).includes(value);
