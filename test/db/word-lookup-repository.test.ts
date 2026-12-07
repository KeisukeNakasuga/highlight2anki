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
import type { WordLookup } from "../../src/domain/word-lookup";
import { makeArchiveStore } from "../../src/infrastructure/db/archive-repository";
import { makeCandidateStore } from "../../src/infrastructure/db/candidate-repository";
import { makeJudgmentStore } from "../../src/infrastructure/db/judgment-repository";
import * as schema from "../../src/infrastructure/db/schema";
import { makeWordLookupStore } from "../../src/infrastructure/db/word-lookup-repository";
import { failedWith, run } from "../effect";

// A file, not :memory:: libsql runs a transaction on a new connection, which would see an empty in-memory DB.
const newDb = async () => {
  const dir = await mkdtemp(join(tmpdir(), "highlight2anki-"));
  const db = drizzle(createClient({ url: `file:${join(dir, "archive.db")}` }), { schema });
  await migrate(db, { migrationsFolder: `${import.meta.dir}/../../drizzle` });
  return db;
};
type Db = Awaited<ReturnType<typeof newDb>>;

const content = (text: string): CandidateContent => ({ text, note: null, title: "Title", authors: "Author", location: 1 });
const judgment = (kind: Judgment["kind"]): Judgment => ({
  kind,
  confidence: 0.9,
  probabilities: { word: 0.7, phrase: 0.1, sentence: 0.1, skip: 0.1 },
  model: "jev-1.14.0",
});
const dictionarySource = ["https://en.wiktionary.org/wiki/bank"];
const models = { sense: "jev-1.14.0", example: "claude-opus-5-5", translation: "claude-opus-5-5" };
const found: WordLookup = {
  status: "found",
  sense: { partOfSpeech: "noun", definition: "The edge of a river.", examples: [] },
  senseConfidence: 0.65,
  example: { origin: "generated", text: "We sat on the bank.", model: "claude-opus-5-5" },
  translation: { sentence: "私たちは土手に座った。", gloss: "土手", model: "claude-opus-5-5" },
  dictionarySource,
  models,
};

const sorted = <T extends { externalId: string }>(items: readonly T[]) =>
  [...items].sort((
    x,
    y,
  ) => x.externalId.localeCompare(y.externalId));

describe("word lookup repository", () => {
  let db: Db;
  beforeEach(async () => {
    db = await newDb();
    await db.insert(schema.sources).values({ sourceName: "kindle", createdAt: "t0", updatedAt: "t0" });
    const ids = ["a", "b", "c"];
    await run(
      makeArchiveStore(db).applyChanges(
        { source: "kindle", added: ids.map((externalId) => ({ externalId, payload: "{}" })), changed: [], unchanged: [], deleted: [] },
        "t0",
      ),
    );
    await run(
      makeCandidateStore(db).applyChanges(
        { source: "kindle", created: ids.map((externalId) => ({ externalId, content: content(externalId) })), updated: [], withdrawn: [] },
        "t1",
      ),
    );
  });

  test("loads candidates with their latest judgment and the version they were last looked up for", async () => {
    await run(makeJudgmentStore(db).save("kindle", { externalId: "a", version: "t1" }, judgment("word"), "t2"));
    await run(makeJudgmentStore(db).save("kindle", { externalId: "b", version: "t1" }, judgment("sentence"), "t2"));
    await run(makeWordLookupStore(db).save("kindle", { externalId: "a", version: "t1" }, found, "t3"));

    const result = await run(makeWordLookupStore(db).loadLookupable("kindle"));

    expect(Result.isSuccess(result) && sorted(result.success)).toEqual([
      {
        externalId: "a",
        content: content("a"),
        version: "t1",
        withdrawn: false,
        judgment: { kind: "word", version: "t1" },
        lookedUpVersion: "t1",
      },
      {
        externalId: "b",
        content: content("b"),
        version: "t1",
        withdrawn: false,
        judgment: { kind: "sentence", version: "t1" },
        lookedUpVersion: null,
      },
      { externalId: "c", content: content("c"), version: "t1", withdrawn: false, judgment: null, lookedUpVersion: null },
    ]);
  });

  test("stores a found lookup's sense, example, translation and sources", async () => {
    const result = await run(makeWordLookupStore(db).save("kindle", { externalId: "a", version: "t1" }, found, "t3"));

    expect(result).toEqual(Result.succeed(undefined));
    const rows = await db.select().from(schema.wordLookups);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      candidateVersion: "t1",
      status: "found",
      partOfSpeech: "noun",
      definition: "The edge of a river.",
      senseConfidence: 0.65,
      example: "We sat on the bank.",
      exampleOrigin: "generated",
      sentenceJa: "私たちは土手に座った。",
      glossJa: "土手",
      createdAt: "t3",
      updatedAt: "t3",
    });
    expect(JSON.parse(rows[0]!.dictionarySource!)).toEqual(dictionarySource);
    expect(JSON.parse(rows[0]!.models!)).toEqual(models);
  });

  test("a new lookup replaces the earlier one, and not found clears the sense", async () => {
    await run(makeWordLookupStore(db).save("kindle", { externalId: "a", version: "t1" }, found, "t3"));
    await run(makeWordLookupStore(db).save("kindle", { externalId: "a", version: "t4" }, { status: "notFound" }, "t5"));

    const rows = await db.select().from(schema.wordLookups);
    expect(rows).toEqual([
      expect.objectContaining({
        candidateVersion: "t4",
        status: "notFound",
        partOfSpeech: null,
        definition: null,
        senseConfidence: null,
        example: null,
        exampleOrigin: null,
        sentenceJa: null,
        glossJa: null,
        dictionarySource: null,
        models: null,
        createdAt: "t3",
        updatedAt: "t5",
      }),
    ]);
  });

  test("errs for a candidate that does not exist", async () => {
    expect(
      await run(makeWordLookupStore(db).save("kindle", { externalId: "zzz", version: "t1" }, { status: "notFound" }, "t2")),
    ).toEqual(failedWith("no candidate"));
  });
});
