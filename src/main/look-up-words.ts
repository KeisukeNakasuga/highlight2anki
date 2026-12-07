// Looks up the Kindle CardCandidates judged a word: the sense meant, an example sentence, and its
// Japanese translation. Free Dictionary for the senses, Jev to choose one, Claude for what has to be written.
// Usage: docker compose run --rm app bun src/main/look-up-words.ts

import { BunRuntime } from "@effect/platform-bun";
import { Console, Effect, Layer } from "effect";
import { dictionaryExamples, firstExample } from "../application/example-sentences";
import { lookUpWords } from "../application/look-up-words";
import { ExampleSentences } from "../application/ports";
import { NEEDS_CHECK_BELOW } from "../domain/judgment";
import { claudeExamples } from "../infrastructure/anthropic/claude-examples";
import { ClaudeMessages, claudeMessagesLayer } from "../infrastructure/anthropic/claude";
import { claudeTranslatorLayer } from "../infrastructure/anthropic/claude-translator";
import { dbLayer } from "../infrastructure/db/client";
import { wordLookupStoreLayer } from "../infrastructure/db/word-lookup-repository";
import { freeDictionaryLayer } from "../infrastructure/free-dictionary/free-dictionary";
import { jevSenseChooserLayer } from "../infrastructure/typesafe/jev-sense-chooser";

// Kept small while the pipeline is new; raised step by step once the lookups look right.
const LIMIT_PER_RUN = 50;

// The dictionary's own example when it uses the word as written; otherwise Claude writes one.
const exampleSentencesLayer = Layer.effect(
  ExampleSentences,
  Effect.map(ClaudeMessages, (create) => firstExample(dictionaryExamples, claudeExamples(create))),
);

const program = Effect.gen(function* () {
  const { lookedUp, found, notFound, notFoundWords, needsCheck, generatedExamples, waiting } = yield* lookUpWords(
    "kindle",
    LIMIT_PER_RUN,
    new Date().toISOString(),
  );
  yield* Console.log(
    `Kindle word lookups: ${lookedUp} looked up (${found} found, ${notFound} not in the dictionary; ` +
      `${needsCheck} with the sense below ${NEEDS_CHECK_BELOW * 100}% confidence, ${generatedExamples} with a ` +
      `generated example), ${waiting} still waiting.`,
  );
  if (notFoundWords.length > 0) {
    yield* Console.log(`Not in the dictionary, so no card: ${notFoundWords.join(", ")}`);
  }
});

/** This step with everything it needs; the pipeline runs it too. */
export const lookUpKindleWords = program.pipe(
  Effect.provide(
    Layer.mergeAll(
      freeDictionaryLayer,
      jevSenseChooserLayer,
      Layer.mergeAll(exampleSentencesLayer, claudeTranslatorLayer).pipe(Layer.provide(claudeMessagesLayer)),
      wordLookupStoreLayer.pipe(Layer.provide(dbLayer)),
    ),
  ),
);

if (import.meta.main) BunRuntime.runMain(lookUpKindleWords);
