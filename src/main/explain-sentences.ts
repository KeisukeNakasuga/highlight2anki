// Translates the Kindle CardCandidates judged a sentence or a PHRASE and explains their grammar, with Claude.
// Usage: docker compose run --rm app bun src/main/explain-sentences.ts

import { BunRuntime } from "@effect/platform-bun";
import { Console, Effect, Layer } from "effect";
import { explainSentences } from "../application/explain-sentences";
import { claudeMessagesLayer } from "../infrastructure/anthropic/claude";
import { claudeExplainerLayer } from "../infrastructure/anthropic/claude-explainer";
import { dbLayer } from "../infrastructure/db/client";
import { explanationStoreLayer } from "../infrastructure/db/explanation-repository";

// Kept small while the pipeline is new; raised step by step once the explanations look right.
const LIMIT_PER_RUN = 50;

const program = Effect.gen(function* () {
  const { explained, waiting } = yield* explainSentences("kindle", LIMIT_PER_RUN, new Date().toISOString());
  yield* Console.log(`Kindle explanations: ${explained} explained, ${waiting} still waiting.`);
});

/** This step with everything it needs; the pipeline runs it too. */
export const explainKindleSentences = program.pipe(
  Effect.provide(
    Layer.mergeAll(
      claudeExplainerLayer.pipe(Layer.provide(claudeMessagesLayer)),
      explanationStoreLayer.pipe(Layer.provide(dbLayer)),
    ),
  ),
);

if (import.meta.main) BunRuntime.runMain(explainKindleSentences);
