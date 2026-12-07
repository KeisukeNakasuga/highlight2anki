// Copies every Kindle highlight into the archive.
// Usage: docker compose run --rm app bun src/main/sync-kindle.ts

import { BunRuntime } from "@effect/platform-bun";
import { Config, Console, Effect, Layer, Redacted } from "effect";
import { SourceItems } from "../application/ports";
import { syncArchive } from "../application/sync-archive";
import { archiveStoreLayer } from "../infrastructure/db/archive-repository";
import { dbLayer } from "../infrastructure/db/client";
import { kindleSourceItems } from "../infrastructure/kindle/archive-items";
import type { NotebookGet } from "../infrastructure/kindle/fetch-notebook";
import { notebookHttpGet } from "../infrastructure/kindle/notebook-http";

let requests = 0;
const counted =
  (get: NotebookGet): NotebookGet =>
  (path) =>
    Effect.gen(function* () {
      requests += 1;
      if (requests % 20 === 0) yield* Console.error(`${requests} pages fetched`);
      return yield* get(path);
    });

const kindleLayer = Layer.effect(
  SourceItems,
  Effect.map(Config.Redacted("AMAZON_COOKIE"), (cookie) =>
    kindleSourceItems(counted(notebookHttpGet(Redacted.value(cookie)))),
  ),
);

const program = Effect.gen(function* () {
  const { added, changed, unchanged, deleted } = yield* syncArchive("kindle", new Date().toISOString());
  yield* Console.log(
    `Kindle: ${added} added, ${changed} changed, ${unchanged} unchanged, ${deleted} marked deleted (${requests} pages fetched).`,
  );
});

/** This step with everything it needs; the pipeline runs it too. */
export const syncKindle = program.pipe(
  Effect.provide(Layer.mergeAll(kindleLayer, archiveStoreLayer.pipe(Layer.provide(dbLayer)))),
);

if (import.meta.main) BunRuntime.runMain(syncKindle);
