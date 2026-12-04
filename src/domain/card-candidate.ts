import type { ArchivedItem, SourceName } from "./archive";

// A CardCandidate follows the archived item it came from. When the item changes, the candidate is
// updated; when the item stops qualifying (an adapter rejects it, or it is gone from its source),
// the candidate is withdrawn rather than removed. Later stages carry both through to the card.

/** What a card is built from: the primary source of one highlight and where it was taken from. */
export type CandidateContent = Readonly<{
  text: string;
  note: string | null;
  /** Book or article title. */
  title: string;
  authors: string;
  /** Position within the title, when the source has one. */
  location: number | null;
}>;

export type StoredCandidate = Readonly<{
  /** The archived item's ID within its source. */
  externalId: string;
  content: CandidateContent;
  /** When the item stopped qualifying; null while it still does. */
  withdrawnAt: string | null;
}>;

/** What the source's adapter made of one archived item: its content, or null when it is not meant for study. */
export type AdaptedItem = Readonly<{
  externalId: string;
  content: CandidateContent | null;
}>;

/**
 * Applies the rules every source shares on top of what the adapter decided: an item gone from its
 * source, or with no text to study, is not a candidate.
 */
export const adaptedItem = (item: ArchivedItem, adapted: CandidateContent | null): AdaptedItem => ({
  externalId: item.externalId,
  content: item.deletedAt === null && adapted !== null && adapted.text.trim() !== "" ? adapted : null,
});

export type CandidateChanges = Readonly<{
  source: SourceName;
  /** Qualifying items that have no candidate yet. */
  created: readonly AdaptedCandidate[];
  /** Candidates whose content changed, or that had been withdrawn and qualify again. */
  updated: readonly AdaptedCandidate[];
  /** Candidates, not yet withdrawn, whose item no longer qualifies. */
  withdrawn: readonly string[];
}>;

export type AdaptedCandidate = Readonly<{ externalId: string; content: CandidateContent }>;

export const diffCandidates = (
  source: SourceName,
  stored: readonly StoredCandidate[],
  adapted: readonly AdaptedItem[],
): CandidateChanges => {
  const byId = new Map(stored.map((candidate) => [candidate.externalId, candidate]));
  const qualifying = adapted.flatMap(({ externalId, content }) => (content === null ? [] : [{ externalId, content }]));

  return {
    source,
    created: qualifying.filter((item) => !byId.has(item.externalId)),
    updated: qualifying.filter((item) => {
      const before = byId.get(item.externalId);
      return before !== undefined && (before.withdrawnAt !== null || !sameContent(before.content, item.content));
    }),
    withdrawn: adapted
      .filter((item) => item.content === null && byId.get(item.externalId)?.withdrawnAt === null)
      .map((item) => item.externalId),
  };
};

const sameContent = (a: CandidateContent, b: CandidateContent): boolean =>
  a.text === b.text && a.note === b.note && a.title === b.title && a.authors === b.authors && a.location === b.location;
