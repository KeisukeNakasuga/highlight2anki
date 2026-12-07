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
import type { RegisteredNote } from "../../src/domain/anki-note";
import type { WordLookup } from "../../src/domain/word-lookup";
import { makeArchiveStore } from "../../src/infrastructure/db/archive-repository";
import { makeCandidateStore } from "../../src/infrastructure/db/candidate-repository";
import { makeCardStore } from "../../src/infrastructure/db/card-repository";
import { makeExplanationStore } from "../../src/infrastructure/db/explanation-repository";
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
const found: WordLookup = {
  status: "found",
  sense: { partOfSpeech: "noun", definition: "The edge of a river.", examples: [] },
  senseConfidence: 0.65,
  example: { origin: "generated", text: "We sat on the bank.", model: "claude-opus-5-5" },
  translation: { sentence: "私たちは土手に座った。", gloss: "土手", model: "claude-opus-5-5" },
  dictionarySource: ["https://en.wiktionary.org/wiki/bank"],
  models: { sense: "jev-1.14.0", example: "claude-opus-5-5", translation: "claude-opus-5-5" },
};
const explanation = { translation: "訳", grammar: "文法", model: "claude-opus-5-5" };

const ids = ["word", "sentence", "deleted", "notBlue", "notFound", "dictionaryExample"];

describe("card repository", () => {
  let db: Db;
  beforeEach(async () => {
    db = await newDb();
    await db.insert(schema.sources).values({ sourceName: "kindle", createdAt: "t0", updatedAt: "t0" });
    const archive = makeArchiveStore(db);
    const candidates = makeCandidateStore(db);
    await run(
      archive.applyChanges(
        { source: "kindle", added: ids.map((externalId) => ({ externalId, payload: "{}" })), changed: [], unchanged: [], deleted: [] },
        "t0",
      ),
    );
    await run(
      candidates.applyChanges(
        { source: "kindle", created: ids.map((externalId) => ({ externalId, content: content(externalId) })), updated: [], withdrawn: [] },
        "t1",
      ),
    );
    const judgments = makeJudgmentStore(db);
    await run(judgments.save("kindle", { externalId: "word", version: "t1" }, judgment("word"), "t2"));
    await run(judgments.save("kindle", { externalId: "notFound", version: "t1" }, judgment("word"), "t2"));
    await run(judgments.save("kindle", { externalId: "dictionaryExample", version: "t1" }, judgment("word"), "t2"));
    await run(judgments.save("kindle", { externalId: "sentence", version: "t1" }, judgment("sentence"), "t2"));
    const lookups = makeWordLookupStore(db);
    await run(lookups.save("kindle", { externalId: "word", version: "t1" }, found, "t3"));
    await run(lookups.save("kindle", { externalId: "notFound", version: "t1" }, { status: "notFound" }, "t3"));
    await run(
      lookups.save(
        "kindle",
        { externalId: "dictionaryExample", version: "t1" },
        { ...found, example: { origin: "dictionary", text: "A bank." }, models: { sense: "single-sense", translation: "m" }, translation: { ...found.translation, model: "m" } },
        "t3",
      ),
    );
    await run(makeExplanationStore(db).save("kindle", { externalId: "sentence", version: "t1" }, explanation, "t3"));
    await run(archive.applyChanges({ source: "kindle", added: [], changed: [], unchanged: [], deleted: ["deleted"] }, "t4"));
    await run(candidates.applyChanges({ source: "kindle", created: [], updated: [], withdrawn: ["deleted", "notBlue"] }, "t4"));
  });

  test("loads each candidate with its judgment, lookup, explanation, why it was withdrawn, and its notes", async () => {
    const active: RegisteredNote = { noteId: "1700", type: "word", rendered: "r1", state: { status: "active" } };
    const suspended: RegisteredNote = {
      noteId: "1800",
      type: "sentence",
      rendered: "r2",
      state: { status: "suspended", reason: "kindChanged" },
    };
    await run(makeCardStore(db).saveNote("kindle", "word", active, "t5"));
    await run(makeCardStore(db).saveNote("kindle", "word", suspended, "t5"));

    const result = await run(makeCardStore(db).loadMaterials("kindle"));

    expect(Result.isSuccess(result)).toBe(true);
    const byId = new Map(Result.isSuccess(result) ? result.success.map((m) => [m.externalId, m]) : []);
    expect(byId.get("word")).toEqual({
      externalId: "word",
      content: content("word"),
      version: "t1",
      withdrawal: null,
      judgment: { kind: "word", confidence: 0.9, version: "t1" },
      lookup: { version: "t1", lookup: found },
      explanation: null,
      notes: [active, suspended],
    });
    expect(byId.get("sentence")).toMatchObject({
      judgment: { kind: "sentence", confidence: 0.9, version: "t1" },
      lookup: null,
      explanation: { version: "t1", explanation },
      notes: [],
    });
    expect(byId.get("notFound")?.lookup).toEqual({ version: "t1", lookup: { status: "notFound" } });
    expect(byId.get("dictionaryExample")?.lookup?.lookup).toMatchObject({
      example: { origin: "dictionary", text: "A bank." },
      translation: { model: "m" },
    });
    expect(byId.get("deleted")).toMatchObject({ withdrawal: "deletedFromSource", judgment: null });
    expect(byId.get("notBlue")).toMatchObject({ withdrawal: "noLongerQualifies" });
  });

  test("records a note's later state in place, with the reason it was suspended", async () => {
    const store = makeCardStore(db);
    await run(store.saveNote("kindle", "word", { noteId: "1700", type: "word", rendered: "r1", state: { status: "active" } }, "t5"));
    await run(
      store.saveNote(
        "kindle",
        "word",
        { noteId: "1700", type: "word", rendered: "r1", state: { status: "suspended", reason: "highlightDeleted" } },
        "t6",
      ),
    );

    expect(await db.select().from(schema.ankiNotes)).toEqual([
      expect.objectContaining({
        noteId: "1700",
        noteType: "word",
        rendered: "r1",
        status: "suspended",
        suspendReason: "highlightDeleted",
        createdAt: "t5",
        updatedAt: "t6",
      }),
    ]);

    await run(store.saveNote("kindle", "word", { noteId: "1700", type: "word", rendered: "r2", state: { status: "active" } }, "t7"));
    expect(await db.select().from(schema.ankiNotes)).toEqual([
      expect.objectContaining({ rendered: "r2", status: "active", suspendReason: null }),
    ]);
  });

  test("errs for a candidate that does not exist, and on a stored state it does not know", async () => {
    const store = makeCardStore(db);
    const note: RegisteredNote = { noteId: "1700", type: "word", rendered: "r", state: { status: "active" } };

    expect(await run(store.saveNote("kindle", "zzz", note, "t5"))).toEqual(failedWith("no candidate"));

    await run(store.saveNote("kindle", "word", note, "t5"));
    await db.update(schema.ankiNotes).set({ status: "archived" });
    expect(await run(store.loadMaterials("kindle"))).toEqual(failedWith("unknown status 'archived'"));
  });
});
