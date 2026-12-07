// Judges what kind of card each Kindle CardCandidate becomes (the type judgment), with TypeSafe's Jev.
// Usage: docker compose run --rm app bun src/main/judge-candidates.ts

import { BunRuntime } from "@effect/platform-bun";
import { Console, Effect, Layer } from "effect";
import { judgeCandidates } from "../application/judge-candidates";
import { NEEDS_CHECK_BELOW } from "../domain/judgment";
import { dbLayer } from "../infrastructure/db/client";
import { judgmentStoreLayer } from "../infrastructure/db/judgment-repository";
import { jevJudgeLayer } from "../infrastructure/typesafe/jev-judge";

// Kept small while the pipeline is new; raised step by step once the judgments look right.
const LIMIT_PER_RUN = 50;

const program = Effect.gen(function* () {
  const { judged, byKind, needsCheck, waiting } = yield* judgeCandidates(
    "kindle",
    LIMIT_PER_RUN,
    new Date().toISOString(),
  );
  yield* Console.log(
    `Kindle judgments: ${judged} judged (${byKind.word} word, ${byKind.phrase} phrase, ${byKind.sentence} sentence, ` +
      `${byKind.skip} skip; ${needsCheck} below ${NEEDS_CHECK_BELOW * 100}% confidence), ${waiting} still waiting.`,
  );
});

/** This step with everything it needs; the pipeline runs it too. */
export const judgeKindleCandidates = program.pipe(
  Effect.provide(Layer.mergeAll(jevJudgeLayer, judgmentStoreLayer.pipe(Layer.provide(dbLayer)))),
);

if (import.meta.main) BunRuntime.runMain(judgeKindleCandidates);
