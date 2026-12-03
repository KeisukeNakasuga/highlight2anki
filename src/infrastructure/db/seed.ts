import { BunRuntime } from "@effect/platform-bun";
import { Effect } from "effect";
import { dbLayer } from "./client";
import { Db, query } from "./helpers";
import { sources } from "./schema";

const sourceNames = ["kindle", "readwise"];

const seed = Effect.gen(function* () {
  const db = yield* Db;
  yield* Effect.forEach(
    sourceNames,
    (sourceName) => {
      const now = new Date().toISOString();
      return query("Seed", () =>
        db.insert(sources).values({ sourceName, createdAt: now, updatedAt: now }).onConflictDoNothing(),
      );
    },
    { discard: true },
  );
});

BunRuntime.runMain(seed.pipe(Effect.provide(dbLayer)));
