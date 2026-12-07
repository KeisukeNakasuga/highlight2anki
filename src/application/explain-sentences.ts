import { Effect, pipe } from "effect";
import type { SourceName } from "../domain/archive";
import { candidatesToExplain, type Explanation } from "../domain/sentence-explanation";
import type { Failure } from "../shared/failure";
import { ExplanationStore, SentenceExplainer } from "./ports";

export type ExplainSummary = Readonly<{
  explained: number;
  /** Still needing an explanation after this run. */
  waiting: number;
}>;

/**
 * Explains up to `limit` sentence and phrase candidates of one source that need it, one at a time,
 * saving each explanation as soon as it is made. Stops at the first failure; the explanations saved
 * before it are kept.
 */
export const explainSentences = (
  source: SourceName,
  limit: number,
  now: string,
): Effect.Effect<ExplainSummary, Failure<string>, SentenceExplainer | ExplanationStore> =>
  Effect.gen(function* () {
    const explainer = yield* SentenceExplainer;
    const explanations = yield* ExplanationStore;

    const candidates = yield* explanations.loadExplainable(source);
    const backlog = candidatesToExplain(candidates);
    const made = yield* Effect.forEach(backlog.slice(0, limit), (candidate, explainedBefore) =>
      pipe(
        explainer.explain(candidate.content),
        Effect.tap((explanation) => explanations.save(source, candidate, explanation, now)),
        Effect.mapError((failure) => ({
          ...failure,
          message: `${failure.message} (candidate ${candidate.externalId}; ${explainedBefore} explained before it)`,
        })),
      ),
    );
    return summarize(made, backlog.length);
  });

const summarize = (explanations: readonly Explanation[], backlog: number): ExplainSummary => ({
  explained: explanations.length,
  waiting: backlog - explanations.length,
});
