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
import type { Explanation } from "../../src/domain/sentence-explanation";
import { makeArchiveStore } from "../../src/infrastructure/db/archive-repository";
import { makeCandidateStore } from "../../src/infrastructure/db/candidate-repository";
import { makeExplanationStore } from "../../src/infrastructure/db/explanation-repository";
import { makeJudgmentStore } from "../../src/infrastructure/db/judgment-repository";
import * as schema from "../../src/infrastructure/db/schema";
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
const explanation: Explanation = { translation: "知っていたら来たのに。", grammar: "倒置", model: "claude-opus-5-5" };

const sorted = <T extends { externalId: string }>(items: readonly T[]) =>
  [...items].sort((
    x,
    y,
  ) => x.externalId.localeCompare(y.externalId));

describe("explanation repository", () => {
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

  test("loads candidates with their latest judgment and the version they were last explained for", async () => {
    await run(makeJudgmentStore(db).save("kindle", { externalId: "a", version: "t1" }, judgment("sentence"), "t2"));
    await run(makeJudgmentStore(db).save("kindle", { externalId: "b", version: "t1" }, judgment("phrase"), "t2"));
    await run(makeExplanationStore(db).save("kindle", { externalId: "a", version: "t1" }, explanation, "t3"));

    const result = await run(makeExplanationStore(db).loadExplainable("kindle"));

    expect(Result.isSuccess(result) && sorted(result.success)).toEqual([
      {
        externalId: "a",
        content: content("a"),
        version: "t1",
        withdrawn: false,
        judgment: { kind: "sentence", version: "t1" },
        explainedVersion: "t1",
      },
      {
        externalId: "b",
        content: content("b"),
        version: "t1",
        withdrawn: false,
        judgment: { kind: "phrase", version: "t1" },
        explainedVersion: null,
      },
      { externalId: "c", content: content("c"), version: "t1", withdrawn: false, judgment: null, explainedVersion: null },
    ]);
  });

  test("a new explanation replaces the earlier one", async () => {
    await run(makeExplanationStore(db).save("kindle", { externalId: "a", version: "t1" }, explanation, "t3"));
    const result = await run(
      makeExplanationStore(db).save("kindle", { externalId: "a", version: "t4" }, { ...explanation, grammar: "仮定法" }, "t5"),
    );

    expect(result).toEqual(Result.succeed(undefined));
    expect(await db.select().from(schema.sentenceExplanations)).toEqual([
      expect.objectContaining({
        candidateVersion: "t4",
        translationJa: "知っていたら来たのに。",
        grammarJa: "仮定法",
        model: "claude-opus-5-5",
        createdAt: "t3",
        updatedAt: "t5",
      }),
    ]);
  });

  test("errs for a candidate that does not exist", async () => {
    expect(
      await run(makeExplanationStore(db).save("kindle", { externalId: "zzz", version: "t1" }, explanation, "t2")),
    ).toEqual(failedWith("no candidate"));
  });
});
