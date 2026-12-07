import { describe, expect, test } from "bun:test";
import {
  candidatesToLookUp,
  containsWord,
  headword,
  lookupNeedsCheck,
  type LookupCandidate,
  type WordLookup,
} from "../../src/domain/word-lookup";

const candidate = (externalId: string, overrides: Partial<LookupCandidate> = {}): LookupCandidate => ({
  externalId,
  content: { text: externalId, note: null, title: "Title", authors: "Author", location: 1 },
  version: "t1",
  withdrawn: false,
  judgment: { kind: "word", version: "t1" },
  lookedUpVersion: null,
  ...overrides,
});

const found = (senseConfidence: number): WordLookup => ({
  status: "found",
  sense: { partOfSpeech: "noun", definition: "d", examples: [] },
  senseConfidence,
  example: { origin: "dictionary", text: "e" },
  translation: { sentence: "s", gloss: "g", model: "m" },
  dictionarySource: [],
  models: {},
});

describe("candidatesToLookUp", () => {
  test("picks words judged for their current version that were never looked up or changed since", () => {
    const picked = candidatesToLookUp([
      candidate("new"),
      candidate("changed", { version: "t2", judgment: { kind: "word", version: "t2" }, lookedUpVersion: "t1" }),
      candidate("done", { lookedUpVersion: "t1" }),
      candidate("sentence", { judgment: { kind: "sentence", version: "t1" } }),
      candidate("unjudged", { judgment: null }),
      candidate("judged-before-change", { version: "t2", judgment: { kind: "word", version: "t1" } }),
      candidate("withdrawn", { withdrawn: true }),
    ]);

    expect(picked.map((c) => c.externalId)).toEqual(["new", "changed"]);
  });

  test("takes the oldest first", () => {
    const picked = candidatesToLookUp([
      candidate("b", { version: "t2", judgment: { kind: "word", version: "t2" } }),
      candidate("c"),
      candidate("a"),
    ]);

    expect(picked.map((c) => c.externalId)).toEqual(["a", "c", "b"]);
  });
});

describe("lookupNeedsCheck", () => {
  test("a found lookup under 70% sense confidence needs a check", () => {
    expect(lookupNeedsCheck(found(0.69))).toBe(true);
    expect(lookupNeedsCheck(found(0.7))).toBe(false);
    expect(lookupNeedsCheck({ status: "notFound" })).toBe(false);
  });
});

describe("headword", () => {
  test("drops the punctuation and space a selection picks up around the word", () => {
    expect(headword(" serendipity, ")).toBe("serendipity");
    expect(headword("“give up”.")).toBe("give up");
    expect(headword("rock 'n' roll")).toBe("rock 'n' roll");
  });
});

describe("containsWord", () => {
  test("finds the word as a whole word, ignoring case", () => {
    expect(containsWord("Serendipity led us here.", "serendipity")).toBe(true);
    expect(containsWord("Don't give up now.", "give up")).toBe(true);
  });

  test("does not count the word inside another word or an inflected form", () => {
    expect(containsWord("The cathedral was vast.", "cat")).toBe(false);
    expect(containsWord("She gave up.", "give up")).toBe(false);
  });

  test("treats the word's characters literally", () => {
    expect(containsWord("Use C++ daily.", "C++")).toBe(true);
    expect(containsWord("Use Cxx daily.", "C..")).toBe(false);
  });
});
