import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { Config, Effect, Layer, Redacted } from "effect";
import { Db } from "./helpers";
import * as schema from "./schema";

/**
 * Connects to Turso with TURSO_DATABASE_URL and TURSO_AUTH_TOKEN, and closes the connection when
 * the program that uses it ends. A missing variable fails before any query runs.
 */
export const dbLayer = Layer.effect(
  Db,
  Effect.gen(function* () {
    const url = yield* Config.NonEmptyString("TURSO_DATABASE_URL");
    const authToken = yield* Config.Redacted("TURSO_AUTH_TOKEN");
    const client = yield* Effect.acquireRelease(
      Effect.sync(() => createClient({ url, authToken: Redacted.value(authToken) })),
      (opened) => Effect.sync(() => opened.close()),
    );
    return drizzle(client, { schema });
  }),
);
