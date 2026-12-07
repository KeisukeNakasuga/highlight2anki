import type { CandidateContent } from "./card-candidate";
import { NEEDS_CHECK_BELOW, type CandidateKind } from "./judgment";

// The dictionary stage: for a candidate judged a word, the material for its WORD card. A lookup
// belongs to one version of the candidate; when the candidate changes, it is looked up again.

/** One meaning of a word, as the dictionary gives it. */
export type Sense = Readonly<{
  partOfSpeech: string;
  definition: string;
  examples: readonly string[];
}>;

export type DictionaryEntry = Readonly<{
  word: string;
  senses: readonly Sense[];
  /** Where the dictionary took the entry from. */
  sourceUrls: readonly string[];
}>;

/** An English sentence that uses the word in the chosen sense; it becomes the cloze. */
export type Example =
  | Readonly<{ origin: "dictionary"; text: string }>
  | Readonly<{ origin: "generated"; text: string; model: string }>;

export type ExampleOrigin = Example["origin"];

/** Both in Japanese: the example sentence's translation, and the word's meaning in the chosen sense. */
export type Translation = Readonly<{
  sentence: string;
  gloss: string;
  model: string;
}>;

export type SenseChoice = Readonly<{
  /** Index into the entry's senses. */
  index: number;
  /** 0 to 1: how sure the chooser is of the sense. */
  confidence: number;
  model: string;
}>;

/** Recorded in `models` when an entry has one sense, so nothing had to choose. */
export const SINGLE_SENSE = "single-sense";

export type WordLookup =
  | Readonly<{
      status: "found";
      sense: Sense;
      senseConfidence: number;
      example: Example;
      translation: Translation;
      dictionarySource: readonly string[];
      /** The model behind each generated part: sense, example (when generated), translation. */
      models: Readonly<Record<string, string>>;
    }>
  | Readonly<{ status: "notFound" }>;

/** A lookup less sure of its sense than the type judgment's threshold marks the card "needs check". */
export const lookupNeedsCheck = (lookup: WordLookup): boolean =>
  lookup.status === "found" && lookup.senseConfidence < NEEDS_CHECK_BELOW;

export type LookupCandidate = Readonly<{
  externalId: string;
  content: CandidateContent;
  /** Identifies the candidate's current content; changes whenever the candidate does. */
  version: string;
  withdrawn: boolean;
  /** The latest type judgment and the version it was made for; null if never judged. */
  judgment: Readonly<{ kind: CandidateKind; version: string }> | null;
  /** The version the latest lookup was made for; null if never looked up. */
  lookedUpVersion: string | null;
}>;

/**
 * Candidates that need a lookup: not withdrawn, judged a word for their current version, and never
 * looked up or changed since. Oldest first.
 */
export const candidatesToLookUp = (candidates: readonly LookupCandidate[]): readonly LookupCandidate[] =>
  candidates
    .filter(
      (c) =>
        !c.withdrawn &&
        c.judgment?.kind === "word" &&
        c.judgment.version === c.version &&
        c.lookedUpVersion !== c.version,
    )
    .toSorted((
      a,
      b,
    ) => a.version.localeCompare(b.version) || a.externalId.localeCompare(b.externalId));

/** The word to look up in a highlight: its text without the punctuation a selection picks up around it. */
export const headword = (text: string): string => text.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** Whether `sentence` contains `word` as a whole word, ignoring case; the cloze needs that exact form. */
export const containsWord = (
  sentence: string,
  word: string,
): boolean => wordPattern(word, "iu").test(sentence);

/** Matches `word` as a whole word, ignoring case. Add "g" to the flags to find every use. */
export const wordPattern = (
  word: string,
  flags: string,
): RegExp => {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, flags);
};
