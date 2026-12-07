import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { dictionaryExamples, firstExample } from "../../src/application/example-sentences";
import { lookUpWords } from "../../src/application/look-up-words";
import { Dictionary, ExampleSentences, SenseChooser, Translator, WordLookupStore } from "../../src/application/ports";
import type { DictionaryEntry, LookupCandidate, Sense, WordLookup } from "../../src/domain/word-lookup";
import type { Failure } from "../../src/shared/failure";
import { failedWith, run, testFailure } from "../effect";

const candidate = (text: string, overrides: Partial<LookupCandidate> = {}): LookupCandidate => ({
  externalId: text,
  content: { text, note: "a note", title: "Title", authors: "Author", location: 1 },
  version: "t1",
  withdrawn: false,
  judgment: { kind: "word", version: "t1" },
  lookedUpVersion: null,
  ...overrides,
});

const river: Sense = { partOfSpeech: "noun", definition: "the land beside a river", examples: ["We sat on the bank."] };
const money: Sense = { partOfSpeech: "noun", definition: "a place that keeps money", examples: [] };
const luck: Sense = {
  partOfSpeech: "noun",
  definition: "finding good things by chance",
  examples: ["Serendipity brought us here."],
};

const entries: Record<string, DictionaryEntry> = {
  bank: { word: "bank", senses: [river, money], sourceUrls: ["https://en.wiktionary.org/wiki/bank"] },
  serendipity: { word: "serendipity", senses: [luck], sourceUrls: ["https://en.wiktionary.org/wiki/serendipity"] },
};

// Stand-ins for the outside world. The chooser picks "money" for bank, not sure of it.
const dictionary: Dictionary = {
  lookup: (word) =>
    word === "broken" ? Effect.fail<Failure<string>>(testFailure("dictionary down")) : Effect.succeed(entries[word] ?? null),
};
const chooser = () => {
  const asked: string[] = [];
  const service: SenseChooser = {
    choose: (word, senses) =>
      Effect.sync(() => {
        asked.push(word);
        return { index: senses.indexOf(money), confidence: 0.6, model: "jev-1.14.0" };
      }),
  };
  return { service, asked };
};
const generated: ExampleSentences = {
  find: (word) => Effect.succeed({ origin: "generated", text: `A ${word} sentence.`, model: "claude-opus-5-5" }),
};
const translator: Translator = {
  translate: ({ sentence }) => Effect.succeed({ sentence: `ja: ${sentence}`, gloss: "ja gloss", model: "claude-opus-5-5" }),
};

// A lookup store holding `candidates` that records each saved lookup.
const fakeLookups = (...candidates: LookupCandidate[]) => {
  const saved: [string, string, WordLookup, string][] = [];
  const store: WordLookupStore = {
    loadLookupable: () => Effect.succeed(candidates),
    save: (
      _source,
      c,
      lookup,
      now,
    ) => Effect.sync(() => void saved.push([c.externalId, c.version, lookup, now])),
  };
  return { store, saved };
};

const runLookUp = (
  lookups: WordLookupStore,
  senseChooser: SenseChooser,
  limit: number,
) =>
  run(
    lookUpWords("kindle", limit, "t9").pipe(
      Effect.provideService(Dictionary, dictionary),
      Effect.provideService(SenseChooser, senseChooser),
      Effect.provideService(ExampleSentences, firstExample(dictionaryExamples, generated)),
      Effect.provideService(Translator, translator),
      Effect.provideService(WordLookupStore, lookups),
    ),
  );

describe("lookUpWords", () => {
  test("builds a found lookup from the chosen sense, an example and its translation", async () => {
    const lookups = fakeLookups(candidate("bank,"));
    const senses = chooser();

    const result = await runLookUp(lookups.store, senses.service, 50);

    expect(result).toEqual(
      Result.succeed({ lookedUp: 1, found: 1, notFound: 0, notFoundWords: [], needsCheck: 1, generatedExamples: 1, waiting: 0 }),
    );
    expect(senses.asked).toEqual(["bank"]);
    expect(lookups.saved).toEqual([
      [
        "bank,",
        "t1",
        {
          status: "found",
          sense: money,
          senseConfidence: 0.6,
          example: { origin: "generated", text: "A bank sentence.", model: "claude-opus-5-5" },
          translation: { sentence: "ja: A bank sentence.", gloss: "ja gloss", model: "claude-opus-5-5" },
          dictionarySource: ["https://en.wiktionary.org/wiki/bank"],
          models: { sense: "jev-1.14.0", example: "claude-opus-5-5", translation: "claude-opus-5-5" },
        },
        "t9",
      ],
    ]);
  });

  test("uses the only sense without asking the chooser, and the dictionary's example when it has one", async () => {
    const lookups = fakeLookups(candidate("serendipity"));
    const senses = chooser();

    const result = await runLookUp(lookups.store, senses.service, 50);

    expect(result).toEqual(Result.succeed(expect.objectContaining({ found: 1, needsCheck: 0, generatedExamples: 0 })));
    expect(senses.asked).toEqual([]);
    expect(lookups.saved[0]![2]).toMatchObject({
      senseConfidence: 1,
      example: { origin: "dictionary", text: "Serendipity brought us here." },
      translation: { sentence: "ja: Serendipity brought us here." },
      models: { sense: "single-sense", translation: "claude-opus-5-5" },
    });
    expect(lookups.saved[0]![2]).not.toHaveProperty("models.example");
  });

  test("saves a word the dictionary does not have as not found, and names it as looked up", async () => {
    const lookups = fakeLookups(candidate(" qwzx,"));

    const result = await runLookUp(lookups.store, chooser().service, 50);

    expect(result).toEqual(
      Result.succeed(expect.objectContaining({ lookedUp: 1, found: 0, notFound: 1, notFoundWords: ["qwzx"] })),
    );
    expect(lookups.saved).toEqual([[" qwzx,", "t1", { status: "notFound" }, "t9"]]);
  });

  test("looks up only candidates that need it, at most the limit, and reports how many still wait", async () => {
    const lookups = fakeLookups(
      candidate("bank", { version: "t1" }),
      candidate("qwzx", { version: "t2", judgment: { kind: "word", version: "t2" } }),
      candidate("serendipity", { version: "t3", judgment: { kind: "word", version: "t3" } }),
      candidate("done", { lookedUpVersion: "t1" }),
      candidate("A whole sentence.", { judgment: { kind: "sentence", version: "t1" } }),
    );

    const result = await runLookUp(lookups.store, chooser().service, 2);

    expect(result).toEqual(Result.succeed(expect.objectContaining({ lookedUp: 2, waiting: 1 })));
    expect(lookups.saved.map(([id]) => id)).toEqual(["bank", "qwzx"]);
  });

  test("stops at the first failed lookup, keeping the ones saved before it", async () => {
    const lookups = fakeLookups(
      candidate("bank", { version: "t1" }),
      candidate("broken", { version: "t2", judgment: { kind: "word", version: "t2" } }),
      candidate("qwzx", { version: "t3", judgment: { kind: "word", version: "t3" } }),
    );

    const result = await runLookUp(lookups.store, chooser().service, 50);

    expect(result).toEqual(failedWith("dictionary down (candidate broken; 1 looked up before it)"));
    expect(lookups.saved.map(([id]) => id)).toEqual(["bank"]);
  });
});
