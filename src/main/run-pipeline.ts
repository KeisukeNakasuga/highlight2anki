// Runs every step for Kindle in order: sync the archive, build CardCandidates, judge them, look up
// the words, explain the sentences and phrases, and register the cards in Anki. Each step works
// through at most its own limit per run, so a backlog is worked off over several runs.
// Stops at the first step that fails; the steps after it wait for the next run.
// Anki desktop must be running with AnkiConnect.
// Usage: docker compose run --rm app bun src/main/run-pipeline.ts

import { BunRuntime } from "@effect/platform-bun";
import { Effect } from "effect";
import { buildKindleCandidates } from "./build-candidates";
import { explainKindleSentences } from "./explain-sentences";
import { judgeKindleCandidates } from "./judge-candidates";
import { lookUpKindleWords } from "./look-up-words";
import { registerKindleCards } from "./register-cards";
import { syncKindle } from "./sync-kindle";

const pipeline = Effect.gen(function* () {
  yield* syncKindle;
  yield* buildKindleCandidates;
  yield* judgeKindleCandidates;
  yield* lookUpKindleWords;
  yield* explainKindleSentences;
  yield* registerKindleCards;
});

BunRuntime.runMain(pipeline);
