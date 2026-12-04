import { Effect, pipe } from "effect";
import type { SourceName } from "../domain/archive";
import { CANDIDATE_KINDS, candidatesToJudge, needsCheck, type CandidateKind, type Judgment } from "../domain/judgment";
import type { Failure } from "../shared/failure";
import { Judge, JudgmentStore } from "./ports";

export type JudgeSummary = Readonly<{
  judged: number;
  byKind: Readonly<Record<CandidateKind, number>>;
  /** Judged below the confidence threshold. */
  needsCheck: number;
  /** Still needing a judgment after this run. */
  waiting: number;
}>;

/**
 * Judges up to `limit` candidates of one source that need it, one at a time, saving each judgment
 * as soon as it is made. Stops at the first failure; the judgments saved before it are kept.
 */
export const judgeCandidates = (
  source: SourceName,
  limit: number,
  now: string,
): Effect.Effect<JudgeSummary, Failure<string>, Judge | JudgmentStore> =>
  Effect.gen(function* () {
    const judge = yield* Judge;
    const judgments = yield* JudgmentStore;

    const candidates = yield* judgments.loadJudgeable(source);
    const backlog = candidatesToJudge(candidates, Number.POSITIVE_INFINITY);
    const made = yield* Effect.forEach(backlog.slice(0, limit), (candidate, judgedBefore) =>
      pipe(
        judge.judge(candidate.content),
        Effect.tap((judgment) => judgments.save(source, candidate, judgment, now)),
        Effect.mapError((failure) => ({
          ...failure,
          message: `${failure.message} (candidate ${candidate.externalId}; ${judgedBefore} judged before it)`,
        })),
      ),
    );
    return summarize(made, backlog.length);
  });

const summarize = (judgments: readonly Judgment[], backlog: number): JudgeSummary => ({
  judged: judgments.length,
  byKind: Object.fromEntries(
    CANDIDATE_KINDS.map((kind) => [kind, judgments.filter((j) => j.kind === kind).length]),
  ) as Record<CandidateKind, number>,
  needsCheck: judgments.filter((judgment) => needsCheck(judgment)).length,
  waiting: backlog - judgments.length,
});
