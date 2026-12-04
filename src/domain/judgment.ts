import type { CandidateContent } from "./card-candidate";

// Type judgment: what kind of card a CardCandidate becomes. A judgment belongs to one version of the
// candidate; when the candidate changes, it is judged again.

export const CANDIDATE_KINDS = ["word", "phrase", "sentence", "skip"] as const;

/**
 * - word: has its own dictionary entry (single word, phrasal verb, idiom); becomes a WORD card.
 * - phrase: not a full sentence and has no dictionary entry of its own (e.g. a noun phrase); a PHRASE.
 * - sentence: a sentence or clause; becomes a SENT card.
 * - skip: a SKIP; not English to study.
 */
export type CandidateKind = (typeof CANDIDATE_KINDS)[number];

export type Judgment = Readonly<{
  kind: CandidateKind;
  /** 0 to 1: how sure the judge is of `kind`. */
  confidence: number;
  /** The judge's probability for every kind. */
  probabilities: Readonly<Record<CandidateKind, number>>;
  /** The model that judged, as the judge reported it. */
  model: string;
}>;

/** Judgments less confident than this still count, but the card is marked "needs check". */
export const NEEDS_CHECK_BELOW = 0.7;

export const needsCheck = (judgment: Judgment): boolean => judgment.confidence < NEEDS_CHECK_BELOW;

export type JudgeableCandidate = Readonly<{
  externalId: string;
  content: CandidateContent;
  /** Identifies the candidate's current content; changes whenever the candidate does. */
  version: string;
  withdrawn: boolean;
  /** The version the latest judgment was made for; null if never judged. */
  judgedVersion: string | null;
}>;

/**
 * Candidates that need a judgment: not withdrawn, and never judged or changed since. Oldest first,
 * at most `limit`, so a backlog is worked through over several runs.
 */
export const candidatesToJudge = (
  candidates: readonly JudgeableCandidate[],
  limit: number,
): readonly JudgeableCandidate[] =>
  candidates
    .filter((c) => !c.withdrawn && c.judgedVersion !== c.version)
    .toSorted((
      a,
      b,
    ) => a.version.localeCompare(b.version) || a.externalId.localeCompare(b.externalId))
    .slice(0, limit);
