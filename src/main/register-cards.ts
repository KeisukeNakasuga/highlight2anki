// Makes, updates and suspends the Anki notes of the Kindle CardCandidates, through AnkiConnect.
// Anki desktop must be running with AnkiConnect.
// Usage: docker compose run --rm app bun src/main/register-cards.ts

import { BunRuntime } from "@effect/platform-bun";
import { Console, Effect, Layer } from "effect";
import { registerCards } from "../application/register-cards";
import { SUSPEND_REASONS } from "../domain/anki-note";
import { ankiConnectLayer } from "../infrastructure/anki/anki-connect";
import { cardStoreLayer } from "../infrastructure/db/card-repository";
import { dbLayer } from "../infrastructure/db/client";

// Kept small while the pipeline is new; raised step by step once the cards look right.
const LIMIT_PER_RUN = 50;

const program = Effect.gen(function* () {
  const { registered, created, updated, suspended, missingInAnki, notReady, waiting } = yield* registerCards(
    "kindle",
    LIMIT_PER_RUN,
    new Date().toISOString(),
  );
  const suspensions = SUSPEND_REASONS.filter((reason) => suspended[reason] > 0).map(
    (reason) => `${suspended[reason]} ${reason}`,
  );
  yield* Console.log(
    `Kindle cards: ${registered} candidates registered (${created} notes made, ${updated} updated, ` +
      `${suspensions.length === 0 ? "none" : suspensions.join(", ")} suspended, ${missingInAnki} found deleted in Anki), ` +
      `${waiting} still waiting, ${notReady} not ready for a card yet.`,
  );
});

/** This step with everything it needs; the pipeline runs it too. */
export const registerKindleCards = program.pipe(
  Effect.provide(Layer.mergeAll(ankiConnectLayer, cardStoreLayer.pipe(Layer.provide(dbLayer)))),
);

if (import.meta.main) BunRuntime.runMain(registerKindleCards);
