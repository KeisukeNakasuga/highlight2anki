import { sqliteTable, integer, real, text, unique } from "drizzle-orm/sqlite-core";

export const sources = sqliteTable("sources", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceName: text("source_name").notNull().unique(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const archive = sqliteTable(
  "archive",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id),
    externalId: text("external_id").notNull(),
    payload: text("payload").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    /** When a full sync last found the item gone from its source; null while it still exists there. */
    deletedAt: text("deleted_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    sourceExternalUnique: unique().on(table.sourceId, table.externalId),
  }),
);

/** One CardCandidate per archived item that has ever qualified. Rows are withdrawn, never removed. */
export const cardCandidates = sqliteTable("card_candidates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  archiveId: integer("archive_id")
    .notNull()
    .unique()
    .references(() => archive.id),
  text: text("text").notNull(),
  note: text("note"),
  title: text("title").notNull(),
  authors: text("authors").notNull(),
  location: integer("location"),
  /** When the archived item stopped qualifying; null while it still does. */
  withdrawnAt: text("withdrawn_at"),
  createdAt: text("created_at").notNull(),
  /** Moves whenever the content changes or the candidate is withdrawn or comes back. */
  updatedAt: text("updated_at").notNull(),
});

/** The latest type judgment of each CardCandidate. */
export const candidateJudgments = sqliteTable("candidate_judgments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  candidateId: integer("candidate_id")
    .notNull()
    .unique()
    .references(() => cardCandidates.id),
  /** The candidate's updated_at when it was judged; a newer updated_at means it must be judged again. */
  candidateVersion: text("candidate_version").notNull(),
  /** word, phrase, sentence or skip. */
  kind: text("kind").notNull(),
  confidence: real("confidence").notNull(),
  /** JSON object: the judge's probability for each kind. */
  probabilities: text("probabilities").notNull(),
  model: text("model").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** The latest dictionary lookup of each CardCandidate judged a word. Sense columns are null when not found. */
export const wordLookups = sqliteTable("word_lookups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  candidateId: integer("candidate_id")
    .notNull()
    .unique()
    .references(() => cardCandidates.id),
  /** The candidate's updated_at when it was looked up; a newer updated_at means it must be looked up again. */
  candidateVersion: text("candidate_version").notNull(),
  /** found or notFound. */
  status: text("status").notNull(),
  partOfSpeech: text("part_of_speech"),
  definition: text("definition"),
  senseConfidence: real("sense_confidence"),
  example: text("example"),
  /** dictionary or generated. */
  exampleOrigin: text("example_origin"),
  sentenceJa: text("sentence_ja"),
  glossJa: text("gloss_ja"),
  /** JSON array: the URLs the dictionary took the entry from. */
  dictionarySource: text("dictionary_source"),
  /** JSON object: the model behind each generated part. */
  models: text("models"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** The latest explanation of each CardCandidate judged a sentence or a PHRASE. */
export const sentenceExplanations = sqliteTable("sentence_explanations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  candidateId: integer("candidate_id")
    .notNull()
    .unique()
    .references(() => cardCandidates.id),
  /** The candidate's updated_at when it was explained; a newer updated_at means it must be explained again. */
  candidateVersion: text("candidate_version").notNull(),
  translationJa: text("translation_ja").notNull(),
  grammarJa: text("grammar_ja").notNull(),
  model: text("model").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * Every Anki note registered for a CardCandidate: at most one of each note type per candidate.
 * Rows are kept when a note is suspended, with the reason, or found deleted in Anki.
 */
export const ankiNotes = sqliteTable("anki_notes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  candidateId: integer("candidate_id")
    .notNull()
    .references(() => cardCandidates.id),
  /** Anki's note ID. */
  noteId: text("note_id").notNull().unique(),
  /** word or sentence. */
  noteType: text("note_type").notNull(),
  /** The note's content when last written; unchanged content is not written again. */
  rendered: text("rendered").notNull(),
  /** active, suspended, or deletedInAnki (a person deleted it in Anki; it is not made again). */
  status: text("status").notNull(),
  /** Why the note was suspended; null unless suspended. */
  suspendReason: text("suspend_reason"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
