import type { CandidateContent } from "./card-candidate";
import type { CandidateKind } from "./judgment";

// The explanation stage: for a candidate judged a sentence or a PHRASE, the generated content of its
// SENT card. An explanation belongs to one version of the candidate; when the candidate changes, it
// is explained again.

/** Kinds whose card is shaped like a SENT card, and so need an explanation. */
export const EXPLAINED_KINDS: readonly CandidateKind[] = ["sentence", "phrase"];

/** Both in Japanese: a translation of the highlight, and the grammar a learner needs to read it. */
export type Explanation = Readonly<{
  translation: string;
  grammar: string;
  model: string;
}>;

export type ExplainCandidate = Readonly<{
  externalId: string;
  content: CandidateContent;
  /** Identifies the candidate's current content; changes whenever the candidate does. */
  version: string;
  withdrawn: boolean;
  /** The latest type judgment and the version it was made for; null if never judged. */
  judgment: Readonly<{ kind: CandidateKind; version: string }> | null;
  /** The version the latest explanation was made for; null if never explained. */
  explainedVersion: string | null;
}>;

/**
 * Candidates that need an explanation: not withdrawn, judged a sentence or a PHRASE for their
 * current version, and never explained or changed since. Oldest first.
 */
export const candidatesToExplain = (candidates: readonly ExplainCandidate[]): readonly ExplainCandidate[] =>
  candidates
    .filter(
      (c) =>
        !c.withdrawn &&
        c.judgment !== null &&
        EXPLAINED_KINDS.includes(c.judgment.kind) &&
        c.judgment.version === c.version &&
        c.explainedVersion !== c.version,
    )
    .toSorted((
      a,
      b,
    ) => a.version.localeCompare(b.version) || a.externalId.localeCompare(b.externalId));
