// Brings the Kindle CardCandidates in line with the archive.
// Usage: docker compose run --rm app bun src/main/build-candidates.ts

import { BunRuntime } from "@effect/platform-bun";
import { Console, Effect, Layer } from "effect";
import { buildCandidates } from "../application/build-candidates";
import { archiveStoreLayer } from "../infrastructure/db/archive-repository";
import { candidateStoreLayer } from "../infrastructure/db/candidate-repository";
import { dbLayer } from "../infrastructure/db/client";
import { kindleCandidateContent } from "../infrastructure/kindle/candidate-adapter";

const program = Effect.gen(function* () {
  const { created, updated, withdrawn } = yield* buildCandidates(
    (payload) => kindleCandidateContent(payload),
    "kindle",
    new Date().toISOString(),
  );
  yield* Console.log(`Kindle candidates: ${created} created, ${updated} updated, ${withdrawn} withdrawn.`);
});

/** This step with everything it needs; the pipeline runs it too. */
export const buildKindleCandidates = program.pipe(
  Effect.provide(Layer.mergeAll(archiveStoreLayer, candidateStoreLayer).pipe(Layer.provide(dbLayer))),
);

if (import.meta.main) BunRuntime.runMain(buildKindleCandidates);
