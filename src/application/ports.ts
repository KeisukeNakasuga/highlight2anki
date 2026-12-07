import { Context, type Effect, type Result } from "effect";
import type { ArchiveChanges, ArchivedItem, ArchiveItem, SourceName } from "../domain/archive";
import type { CardMaterial, NoteContent, NoteTypeSpec, RegisteredNote, SuspendReason } from "../domain/anki-note";
import type { CandidateChanges, CandidateContent, StoredCandidate } from "../domain/card-candidate";
import type { JudgeableCandidate, Judgment } from "../domain/judgment";
import type { ExplainCandidate, Explanation } from "../domain/sentence-explanation";
import type {
  DictionaryEntry,
  Example,
  LookupCandidate,
  Sense,
  SenseChoice,
  Translation,
  WordLookup,
} from "../domain/word-lookup";
import type { Failure } from "../shared/failure";

// What the application needs from the outside world. Each port is a service: a type for what it
// offers and a key of the same name that a use case yields to get it. Infrastructure provides the
// implementations as Layers; main picks them. The use cases only pass failures on, so a port fails
// with any Failure; implementations tag theirs.

/** Where a source's items come from. */
export type SourceItems = Readonly<{
  /** Fetches every item the source currently has. Fails rather than returning a partial list. */
  fetchItems: () => Effect.Effect<readonly ArchiveItem[], Failure<string>>;
}>;
export const SourceItems = Context.Service<SourceItems>("highlight2anki/SourceItems");

/** The archive: every item each source has ever had. */
export type ArchiveStore = Readonly<{
  /** Reads every archived item of one source, including those marked deleted. */
  load: (source: SourceName) => Effect.Effect<readonly ArchivedItem[], Failure<string>>;
  /** Writes all the changes of one sync at once, stamping them with `now`. */
  applyChanges: (
    changes: ArchiveChanges,
    now: string,
  ) => Effect.Effect<void, Failure<string>>;
}>;
export const ArchiveStore = Context.Service<ArchiveStore>("highlight2anki/ArchiveStore");

/** The CardCandidates made from archived items. */
export type CandidateStore = Readonly<{
  /** Reads every CardCandidate made from one source's archived items, including withdrawn ones. */
  load: (source: SourceName) => Effect.Effect<readonly StoredCandidate[], Failure<string>>;
  /** Writes all the candidate changes of one run at once, stamping them with `now`. */
  applyChanges: (
    changes: CandidateChanges,
    now: string,
  ) => Effect.Effect<void, Failure<string>>;
}>;
export const CandidateStore = Context.Service<CandidateStore>("highlight2anki/CandidateStore");

/** The judgments of what kind of card each candidate becomes. */
export type JudgmentStore = Readonly<{
  /** Reads every candidate of one source with the version its latest judgment was made for. */
  loadJudgeable: (source: SourceName) => Effect.Effect<readonly JudgeableCandidate[], Failure<string>>;
  /** Records the judgment of one candidate version, replacing any earlier judgment of that candidate. */
  save: (
    source: SourceName,
    candidate: Readonly<{ externalId: string; version: string }>,
    judgment: Judgment,
    now: string,
  ) => Effect.Effect<void, Failure<string>>;
}>;
export const JudgmentStore = Context.Service<JudgmentStore>("highlight2anki/JudgmentStore");

/** Makes the type judgment. */
export type Judge = Readonly<{
  /** Judges what kind of card one candidate becomes. */
  judge: (content: CandidateContent) => Effect.Effect<Judgment, Failure<string>>;
}>;
export const Judge = Context.Service<Judge>("highlight2anki/Judge");

/** An English dictionary. */
export type Dictionary = Readonly<{
  /** The entry for `word` with every sense, or null when the dictionary has none. */
  lookup: (word: string) => Effect.Effect<DictionaryEntry | null, Failure<string>>;
}>;
export const Dictionary = Context.Service<Dictionary>("highlight2anki/Dictionary");

/** Picks which of a word's senses the highlight means. */
export type SenseChooser = Readonly<{
  choose: (
    word: string,
    senses: readonly Sense[],
    content: CandidateContent,
  ) => Effect.Effect<SenseChoice, Failure<string>>;
}>;
export const SenseChooser = Context.Service<SenseChooser>("highlight2anki/SenseChooser");

/** Where a WORD card's example sentence comes from. */
export type ExampleSentences = Readonly<{
  /** A sentence using `word`, in that exact form, in `sense`; null when this source has none. */
  find: (
    word: string,
    sense: Sense,
  ) => Effect.Effect<Example | null, Failure<string>>;
}>;
export const ExampleSentences = Context.Service<ExampleSentences>("highlight2anki/ExampleSentences");

/** Translates a WORD card's example sentence and glosses the word, into Japanese. */
export type Translator = Readonly<{
  translate: (
    request: Readonly<{ word: string; sense: Sense; sentence: string }>,
  ) => Effect.Effect<Translation, Failure<string>>;
}>;
export const Translator = Context.Service<Translator>("highlight2anki/Translator");

/** The dictionary lookups made for candidates judged a word. */
export type WordLookupStore = Readonly<{
  /** Reads every candidate of one source with its latest judgment and the version it was last looked up for. */
  loadLookupable: (source: SourceName) => Effect.Effect<readonly LookupCandidate[], Failure<string>>;
  /** Records the lookup of one candidate version, replacing any earlier lookup of that candidate. */
  save: (
    source: SourceName,
    candidate: Readonly<{ externalId: string; version: string }>,
    lookup: WordLookup,
    now: string,
  ) => Effect.Effect<void, Failure<string>>;
}>;
export const WordLookupStore = Context.Service<WordLookupStore>("highlight2anki/WordLookupStore");

/** Writes a SENT card's generated content: the highlight's translation and grammar, in Japanese. */
export type SentenceExplainer = Readonly<{
  explain: (content: CandidateContent) => Effect.Effect<Explanation, Failure<string>>;
}>;
export const SentenceExplainer = Context.Service<SentenceExplainer>("highlight2anki/SentenceExplainer");

/** The explanations made for candidates judged a sentence or a PHRASE. */
export type ExplanationStore = Readonly<{
  /** Reads every candidate of one source with its latest judgment and the version it was last explained for. */
  loadExplainable: (source: SourceName) => Effect.Effect<readonly ExplainCandidate[], Failure<string>>;
  /** Records the explanation of one candidate version, replacing any earlier explanation of that candidate. */
  save: (
    source: SourceName,
    candidate: Readonly<{ externalId: string; version: string }>,
    explanation: Explanation,
    now: string,
  ) => Effect.Effect<void, Failure<string>>;
}>;
export const ExplanationStore = Context.Service<ExplanationStore>("highlight2anki/ExplanationStore");

/** Anki desktop, where the cards are studied. */
export type Anki = Readonly<{
  /** Makes whichever of the note types and decks are missing; leaves the ones that exist as they are. */
  prepare: (
    noteTypes: readonly NoteTypeSpec[],
    decks: readonly string[],
  ) => Effect.Effect<void, Failure<string>>;
  /** Makes a note in its type's deck and returns its ID. */
  create: (note: NoteContent) => Effect.Effect<string, Failure<string>>;
  /**
   * Writes a note's content, keeping the tags a person added, and restores its cards if they were
   * suspended. "missing" when the note is no longer in Anki.
   */
  update: (
    noteId: string,
    note: NoteContent,
  ) => Effect.Effect<"updated" | "missing", Failure<string>>;
  /** Suspends a note's cards and tags it with the reason. "missing" when the note is no longer in Anki. */
  suspend: (
    noteId: string,
    reason: SuspendReason,
  ) => Effect.Effect<"suspended" | "missing", Failure<string>>;
}>;
export const Anki = Context.Service<Anki>("highlight2anki/Anki");

/** The notes registered in Anki for each candidate, and what the earlier stages made for it. */
export type CardStore = Readonly<{
  /** Reads every candidate of one source with its judgment, lookup, explanation and registered notes. */
  loadMaterials: (source: SourceName) => Effect.Effect<readonly CardMaterial[], Failure<string>>;
  /** Records the state of one registered note of a candidate, replacing what was recorded for that note. */
  saveNote: (
    source: SourceName,
    externalId: string,
    note: RegisteredNote,
    now: string,
  ) => Effect.Effect<void, Failure<string>>;
}>;
export const CardStore = Context.Service<CardStore>("highlight2anki/CardStore");

/**
 * A source's adapter: reads one archived payload of that source and returns what a card would be
 * built from, or null when the item is not meant for study. Fails on a payload it cannot read.
 * Not a service: it has no side effects, and which one to use is the caller's choice of source.
 */
export type ToCandidateContent = (payload: string) => Result.Result<CandidateContent | null, Failure<string>>;
