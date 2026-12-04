import { beforeEach, describe, expect, test } from "bun:test";
import { Result } from "effect";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CandidateContent } from "../../src/domain/card-candidate";
import type { Judgment } from "../../src/domain/judgment";
import { makeArchiveStore } from "../../src/infrastructure/db/archive-repository";
import { makeCandidateStore } from "../../src/infrastructure/db/candidate-repository";
import { makeJudgmentStore } from "../../src/infrastructure/db/judgment-repository";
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
const judgmentsOf = (db: Parameters<typeof makeJudgmentStore>[0]) => {
  const store = makeJudgmentStore(db);
  return {
    loadJudgeable: (...args: Parameters<typeof store.loadJudgeable>) => run(store.loadJudgeable(...args)),
    save: (...args: Parameters<typeof store.save>) => run(store.save(...args)),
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
const judgment = (kind: Judgment["kind"], confidence: number): Judgment => ({
  kind,
  confidence,
  probabilities: { word: 0.1, phrase: 0.1, sentence: 0.1, skip: 0.7 },
  model: "jev-1.14.0",
});

const sorted = <T extends { externalId: string }>(items: readonly T[]) =>
  [...items].sort((
    x,
    y,
  ) => x.externalId.localeCompare(y.externalId));

describe("judgment repository", () => {
  let db: Db;
  beforeEach(async () => {
    db = await newDb();
    await db.insert(schema.sources).values({ sourceName: "kindle", createdAt: "t0", updatedAt: "t0" });
    const items = ["a", "b"].map((externalId) => ({ externalId, payload: "{}" }));
    await archiveOf(db).applyChanges({ source: "kindle", added: items, changed: [], unchanged: [], deleted: [] }, "t0");
    await candidatesOf(db).applyChanges(
      {
        source: "kindle",
        created: ["a", "b"].map((externalId) => ({ externalId, content: content(externalId) })),
        updated: [],
        withdrawn: [],
      },
      "t1",
    );
  });

  test("loads candidates with the version they were last judged for", async () => {
    await judgmentsOf(db).save("kindle", { externalId: "a", version: "t1" }, judgment("word", 0.9), "t2");
    await candidatesOf(db).applyChanges({ source: "kindle", created: [], updated: [], withdrawn: ["b"] }, "t3");

    const result = await judgmentsOf(db).loadJudgeable("kindle");

    expect(Result.isSuccess(result) && sorted(result.success)).toEqual([
      { externalId: "a", content: content("a"), version: "t1", withdrawn: false, judgedVersion: "t1" },
      { externalId: "b", content: content("b"), version: "t3", withdrawn: true, judgedVersion: null },
    ]);
  });

  test("a new judgment replaces the earlier one, keeping confidence and probabilities", async () => {
    await judgmentsOf(db).save("kindle", { externalId: "a", version: "t1" }, judgment("word", 0.9), "t2");
    const result = await judgmentsOf(db).save("kindle", { externalId: "a", version: "t3" }, judgment("skip", 0.65), "t4");

    expect(result).toEqual(Result.succeed(undefined));
    const rows = await db.select().from(schema.candidateJudgments);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      candidateVersion: "t3",
      kind: "skip",
      confidence: 0.65,
      model: "jev-1.14.0",
      createdAt: "t2",
      updatedAt: "t4",
    });
    expect(JSON.parse(rows[0]!.probabilities)).toEqual(judgment("skip", 0.65).probabilities);
  });

  test("errs for a candidate that does not exist", async () => {
    expect(await judgmentsOf(db).save("kindle", { externalId: "zzz", version: "t1" }, judgment("word", 1), "t2")).toEqual(failedWith("no candidate"));
  });
});
