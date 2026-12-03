import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { Effect } from "effect";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dbError, query, transaction } from "../../src/infrastructure/db/helpers";
import * as schema from "../../src/infrastructure/db/schema";
import { failedWith, run } from "../effect";

// A file, not :memory:: libsql runs a transaction on a new connection, which would see an empty in-memory DB.
const newDb = async () => {
  const dir = await mkdtemp(join(tmpdir(), "highlight2anki-"));
  const db = drizzle(createClient({ url: `file:${join(dir, "helpers.db")}` }), { schema });
  await migrate(db, { migrationsFolder: `${import.meta.dir}/../../drizzle` });
  return db;
};

describe("transaction", () => {
  test("a failure after a write rolls the write back", async () => {
    const db = await newDb();

    const result = await run(
      transaction("Test", db, (tx) =>
        Effect.gen(function* () {
          yield* query("Test", () => tx.insert(schema.sources).values({ sourceName: "kindle", createdAt: "t0", updatedAt: "t0" }));
          return yield* Effect.fail(dbError("Test: failed after the insert"));
        }),
      ),
    );

    expect(result).toEqual(failedWith("failed after the insert"));
    expect(await db.select().from(schema.sources)).toEqual([]);
  });
});
