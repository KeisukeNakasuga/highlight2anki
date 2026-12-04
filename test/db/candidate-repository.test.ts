import { beforeEach, describe, expect, test } from "bun:test";
import { Result } from "effect";
import { createClient } from "@libsql/client";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CandidateChanges, CandidateContent } from "../../src/domain/card-candidate";
import { makeArchiveStore } from "../../src/infrastructure/db/archive-repository";
import { makeCandidateStore } from "../../src/infrastructure/db/candidate-repository";
import * as schema from "../../src/infrastructure/db/schema";
import { failedWith, run } from "../effect";

const archiveOf = (db: Parameters<typeof makeArchiveStore>[0]) => {
  const store = makeArchiveStore(db);
  return {
    load: (...args: Parameters<typeof store.load>) => run(store.load(...args)),
    applyChanges: (...args: Parameters<typeof store.applyChanges>) => run(store.applyChanges(...args)),
  };
};
const candidatesOf = (db: Parameters<typeof makeCandidateStore>[0]) => {
  const store = makeCandidateStore(db);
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

const content = (text: string): CandidateContent => ({ text, note: null, title: "Title", authors: "Author", location: 1 });

const changes = (partial: Partial<CandidateChanges>): CandidateChanges => ({
  source: "kindle",
  created: [],
  updated: [],
  withdrawn: [],
  ...partial,
});

const rows = (db: Db) =>
  db
    .select({
      externalId: schema.archive.externalId,
      text: schema.cardCandidates.text,
      createdAt: schema.cardCandidates.createdAt,
      updatedAt: schema.cardCandidates.updatedAt,
      withdrawnAt: schema.cardCandidates.withdrawnAt,
    })
    .from(schema.cardCandidates)
    .innerJoin(schema.archive, eq(schema.cardCandidates.archiveId, schema.archive.id))
    .orderBy(asc(schema.archive.externalId));

describe("candidate repository", () => {
  let db: Db;
  beforeEach(async () => {
    db = await newDb();
    await db.insert(schema.sources).values([
      { sourceName: "kindle", createdAt: "t0", updatedAt: "t0" },
      { sourceName: "readwise", createdAt: "t0", updatedAt: "t0" },
    ]);
    const items = ["a", "b", "c"].map((externalId) => ({ externalId, payload: "{}" }));
    await archiveOf(db).applyChanges({ source: "kindle", added: items, changed: [], unchanged: [], deleted: [] }, "t0");
    await archiveOf(db).applyChanges({ source: "readwise", added: items, changed: [], unchanged: [], deleted: [] }, "t0");
    await candidatesOf(db).applyChanges(
      changes({ created: ["a", "b", "c"].map((externalId) => ({ externalId, content: content(`text ${externalId}`) })) }),
      "t1",
    );
  });

  test("created candidates are tied to the archived item of the same source", async () => {
    expect(await rows(db)).toEqual([
      { externalId: "a", text: "text a", createdAt: "t1", updatedAt: "t1", withdrawnAt: null },
      { externalId: "b", text: "text b", createdAt: "t1", updatedAt: "t1", withdrawnAt: null },
      { externalId: "c", text: "text c", createdAt: "t1", updatedAt: "t1", withdrawnAt: null },
    ]);
  });

  test("updates rewrite the content, and withdrawals only stamp the time", async () => {
    const result = await candidatesOf(db).applyChanges(
      changes({ updated: [{ externalId: "a", content: content("edited") }], withdrawn: ["b"] }),
      "t2",
    );

    expect(result).toEqual(Result.succeed(undefined));
    expect(await rows(db)).toEqual([
      { externalId: "a", text: "edited", createdAt: "t1", updatedAt: "t2", withdrawnAt: null },
      { externalId: "b", text: "text b", createdAt: "t1", updatedAt: "t2", withdrawnAt: "t2" },
      { externalId: "c", text: "text c", createdAt: "t1", updatedAt: "t1", withdrawnAt: null },
    ]);
  });

  test("an update clears the withdrawn mark", async () => {
    await candidatesOf(db).applyChanges(changes({ withdrawn: ["c"] }), "t2");
    await candidatesOf(db).applyChanges(changes({ updated: [{ externalId: "c", content: content("text c") }] }), "t3");

    expect((await rows(db))[2]).toMatchObject({ updatedAt: "t3", withdrawnAt: null });
  });

  test("loads one source's candidates, withdrawn ones included", async () => {
    await candidatesOf(db).applyChanges(changes({ withdrawn: ["c"] }), "t2");
    await candidatesOf(db).applyChanges(
      changes({ source: "readwise", created: [{ externalId: "a", content: content("readwise a") }] }),
      "t2",
    );

    const result = await candidatesOf(db).load("kindle");

    expect(Result.isSuccess(result) && [...result.success].sort((
      x,
      y,
    ) => x.externalId.localeCompare(y.externalId))).toEqual([
      { externalId: "a", content: content("text a"), withdrawnAt: null },
      { externalId: "b", content: content("text b"), withdrawnAt: null },
      { externalId: "c", content: content("text c"), withdrawnAt: "t2" },
    ]);
  });

  test("writes nothing when a change names an item missing from the archive", async () => {
    const result = await candidatesOf(db).applyChanges(
      changes({ created: [{ externalId: "zzz", content: content("x") }], withdrawn: ["a"] }),
      "t2",
    );

    expect(result).toEqual(failedWith("not in the archive"));
    expect((await rows(db))[0]).toMatchObject({ withdrawnAt: null });
  });

  test("returns an error when the source has not been seeded", async () => {
    const empty = await newDb();
    expect(await candidatesOf(empty).load("kindle")).toEqual(failedWith("seed"));
    expect(await candidatesOf(empty).applyChanges(changes({}), "t1")).toEqual(failedWith("seed"));
  });
});
