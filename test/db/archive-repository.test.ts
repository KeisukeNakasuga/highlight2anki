import { beforeEach, describe, expect, test } from "bun:test";
import { Result } from "effect";
import { createClient } from "@libsql/client";
import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ArchiveChanges } from "../../src/domain/archive";
import { makeArchiveStore } from "../../src/infrastructure/db/archive-repository";
import * as schema from "../../src/infrastructure/db/schema";
import { failedWith, run } from "../effect";

const archiveOf = (db: Parameters<typeof makeArchiveStore>[0]) => {
  const store = makeArchiveStore(db);
  return {
    load: (...args: Parameters<typeof store.load>) => run(store.load(...args)),
    applyChanges: (...args: Parameters<typeof store.applyChanges>) => run(store.applyChanges(...args)),
  };
};

// A file, not :memory:: libsql runs a transaction on a new connection, which would see an empty in-memory DB.
const newDb = async () => {
  const dir = await mkdtemp(join(tmpdir(), "highlight2anki-"));
  const db = drizzle(createClient({ url: `file:${join(dir, "archive.db")}` }), { schema });
  await migrate(db, { migrationsFolder: `${import.meta.dir}/../../drizzle` });
  return db;
};
type Db = Awaited<ReturnType<typeof newDb>>;

const changes = (partial: Partial<ArchiveChanges>): ArchiveChanges => ({
  source: "kindle",
  added: [],
  changed: [],
  unchanged: [],
  deleted: [],
  ...partial,
});

const rows = (db: Db) =>
  db
    .select({
      externalId: schema.archive.externalId,
      payload: schema.archive.payload,
      fetchedAt: schema.archive.fetchedAt,
      createdAt: schema.archive.createdAt,
      updatedAt: schema.archive.updatedAt,
      deletedAt: schema.archive.deletedAt,
    })
    .from(schema.archive)
    .orderBy(asc(schema.archive.externalId));

describe("archive repository", () => {
  let db: Db;
  beforeEach(async () => {
    db = await newDb();
    await db.insert(schema.sources).values([
      { sourceName: "kindle", createdAt: "t0", updatedAt: "t0" },
      { sourceName: "readwise", createdAt: "t0", updatedAt: "t0" },
    ]);
    await archiveOf(db).applyChanges(
      changes({ added: [{ externalId: "a", payload: "1" }, { externalId: "b", payload: "2" }, { externalId: "c", payload: "3" }] }),
      "t1",
    );
  });

  test("added items get every timestamp set to now", async () => {
    expect((await rows(db))[0]).toEqual({
      externalId: "a",
      payload: "1",
      fetchedAt: "t1",
      createdAt: "t1",
      updatedAt: "t1",
      deletedAt: null,
    });
  });

  test("writes each kind of change with the timestamps it moves", async () => {
    const result = await archiveOf(db).applyChanges(
      changes({ changed: [{ externalId: "a", payload: "1b" }], unchanged: ["b"], deleted: ["c"] }),
      "t2",
    );

    expect(result).toEqual(Result.succeed(undefined));
    expect(await rows(db)).toEqual([
      { externalId: "a", payload: "1b", fetchedAt: "t2", createdAt: "t1", updatedAt: "t2", deletedAt: null },
      { externalId: "b", payload: "2", fetchedAt: "t2", createdAt: "t1", updatedAt: "t1", deletedAt: null },
      { externalId: "c", payload: "3", fetchedAt: "t1", createdAt: "t1", updatedAt: "t2", deletedAt: "t2" },
    ]);
  });

  test("a changed item clears its deleted mark", async () => {
    await archiveOf(db).applyChanges(changes({ deleted: ["c"] }), "t2");
    await archiveOf(db).applyChanges(changes({ changed: [{ externalId: "c", payload: "3" }] }), "t3");

    expect((await rows(db))[2]).toMatchObject({ fetchedAt: "t3", updatedAt: "t3", deletedAt: null });
  });

  test("loads one source's items, deleted ones included", async () => {
    await archiveOf(db).applyChanges(changes({ deleted: ["c"] }), "t2");
    await archiveOf(db).applyChanges(changes({ source: "readwise", added: [{ externalId: "r", payload: "x" }] }), "t2");

    const result = await archiveOf(db).load("kindle");

    expect(Result.isSuccess(result) && [...result.success].sort((
      x,
      y,
    ) => x.externalId.localeCompare(y.externalId))).toEqual([
      { externalId: "a", payload: "1", deletedAt: null },
      { externalId: "b", payload: "2", deletedAt: null },
      { externalId: "c", payload: "3", deletedAt: "t2" },
    ]);
  });

  test("returns an error when the source has not been seeded", async () => {
    const empty = await newDb();
    expect(await archiveOf(empty).load("kindle")).toEqual(failedWith("seed"));
    expect(await archiveOf(empty).applyChanges(changes({}), "t1")).toEqual(failedWith("seed"));
  });
});
