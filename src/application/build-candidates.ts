import { Effect, Result } from "effect";
import type { ArchivedItem, SourceName } from "../domain/archive";
import { adaptedItem, diffCandidates, type AdaptedItem, type CandidateChanges } from "../domain/card-candidate";
import type { Failure } from "../shared/failure";
import { ArchiveStore, CandidateStore, type ToCandidateContent } from "./ports";

export type BuildSummary = Readonly<{
  created: number;
  updated: number;
  withdrawn: number;
}>;

/**
 * Brings one source's CardCandidates in line with its archive: new, changed and withdrawn.
 * `toContent` is the adapter of that source.
 */
export const buildCandidates = (
  toContent: ToCandidateContent,
  source: SourceName,
  now: string,
): Effect.Effect<BuildSummary, Failure<string>, ArchiveStore | CandidateStore> =>
  Effect.gen(function* () {
    const archive = yield* ArchiveStore;
    const candidates = yield* CandidateStore;

    const archived = yield* archive.load(source);
    const adapted = yield* Effect.fromResult(adaptAll(toContent, archived));
    const stored = yield* candidates.load(source);
    const changes = diffCandidates(source, stored, adapted);
    yield* candidates.applyChanges(changes, now);
    return summarize(changes);
  });

// Fails on the first payload the adapter cannot read.
const adaptAll = (
  toContent: ToCandidateContent,
  archived: readonly ArchivedItem[],
): Result.Result<AdaptedItem[], Failure<string>> =>
  Result.all(archived.map((item) => Result.map(toContent(item.payload), (content) => adaptedItem(item, content))));

const summarize = (changes: CandidateChanges): BuildSummary => ({
  created: changes.created.length,
  updated: changes.updated.length,
  withdrawn: changes.withdrawn.length,
});
