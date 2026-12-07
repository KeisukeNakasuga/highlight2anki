import { describe, expect, test } from "bun:test";
import {
  desiredNote,
  mergeTags,
  withSuspendedTag,
  NOTE_TYPE_SPECS,
  NOTE_TYPES,
  planNotes,
  renderedKey,
  type CardMaterial,
  type NoteContent,
  type RegisteredNote,
} from "../../src/domain/anki-note";
import type { WordLookup } from "../../src/domain/word-lookup";

const found: WordLookup = {
  status: "found",
  sense: { partOfSpeech: "verb", definition: "To stop trying.", examples: [] },
  senseConfidence: 0.9,
  example: { origin: "generated", text: "Don't give up, and never Give Up <now>.", model: "claude-opus-5-5" },
  translation: { sentence: "あきらめないで。", gloss: "あきらめる", model: "claude-opus-5-5" },
  dictionarySource: ["https://en.wiktionary.org/wiki/give_up"],
  models: {},
};

const word = (overrides: Partial<CardMaterial> = {}): CardMaterial => ({
  externalId: "w",
  content: { text: "give up,", note: "a note\non two lines", title: "Book", authors: "Author", location: 42 },
  version: "t1",
  withdrawal: null,
  judgment: { kind: "word", confidence: 0.9, version: "t1" },
  lookup: { version: "t1", lookup: found },
  explanation: null,
  notes: [],
  ...overrides,
});

const sentence = (overrides: Partial<CardMaterial> = {}): CardMaterial => ({
  externalId: "s",
  content: { text: "Had I known, I'd have come.", note: null, title: "Book", authors: "Author", location: null },
  version: "t1",
  withdrawal: null,
  judgment: { kind: "sentence", confidence: 0.9, version: "t1" },
  lookup: null,
  explanation: { version: "t1", explanation: { translation: "知っていたら来た。", grammar: "倒置\nif の省略", model: "claude-opus-5-5" } },
  notes: [],
  ...overrides,
});

const noteOf = (material: CardMaterial): NoteContent => {
  const desired = desiredNote(material);
  if (desired.status !== "note") throw new Error(`no note: ${JSON.stringify(desired)}`);
  return desired.note;
};

const registered = (
  type: RegisteredNote["type"],
  state: RegisteredNote["state"],
  rendered = "old",
): RegisteredNote => ({ noteId: `${type}-1`, type, rendered, state });

describe("desiredNote", () => {
  test("a word found in the dictionary makes a WORD note with the word blanked out", () => {
    const note = noteOf(word());

    expect(note.type).toBe("word");
    expect(note.fields).toEqual({
      Word: "give up",
      Cloze: 'Don&#39;t <span class="blank">[...]</span>, and never <span class="blank">[...]</span> &lt;now&gt;.',
      SentenceJa: "あきらめないで。",
      Sentence: "Don&#39;t <b>give up</b>, and never <b>Give Up</b> &lt;now&gt;.",
      Definition: "(verb) To stop trying.",
      Meaning: "あきらめる",
      Highlight: "give up,",
      Note: "a note<br>on two lines",
      Source: "Book — Author、位置No. 42",
      Provenance:
        "例文: claude-opus-5-5が作成<br>訳: claude-opus-5-5<br>" +
        '辞書: <a href="https://en.wiktionary.org/wiki/give_up">https://en.wiktionary.org/wiki/give_up</a>',
    });
    expect(note.tags).toEqual(["highlight2anki", "highlight2anki::word", "highlight2anki::generated-example"]);
  });

  test("links only web addresses among the dictionary's sources", () => {
    const note = noteOf(
      word({
        lookup: {
          version: "t1",
          lookup: { ...found, dictionarySource: ["javascript:alert(1)", "https://example.org/?a=1&b=\"2\""] },
        },
      }),
    );

    expect(note.fields.Provenance).toEndWith(
      "辞書: javascript:alert(1)<br>" +
        '辞書: <a href="https://example.org/?a=1&amp;b=&quot;2&quot;">https://example.org/?a=1&amp;b=&quot;2&quot;</a>',
    );
  });

  test("marks a WORD note needs check when the judgment or the sense is below the threshold", () => {
    const unsureKind = word({ judgment: { kind: "word", confidence: 0.6, version: "t1" } });
    const unsureSense = word({ lookup: { version: "t1", lookup: { ...found, senseConfidence: 0.5 } } });
    const dictionaryExample = word({
      lookup: { version: "t1", lookup: { ...found, example: { origin: "dictionary", text: "Give up." } } },
    });

    expect(noteOf(unsureKind).tags).toContain("highlight2anki::needs-check");
    expect(noteOf(unsureSense).tags).toContain("highlight2anki::needs-check");
    expect(noteOf(dictionaryExample).tags).toEqual(["highlight2anki", "highlight2anki::word"]);
    expect(noteOf(dictionaryExample).fields.Provenance).toStartWith("例文: 辞書<br>");
  });

  test("a sentence or a phrase makes a SENT note with its translation and grammar", () => {
    const note = noteOf(sentence());
    const phrase = noteOf(
      sentence({ judgment: { kind: "phrase", confidence: 0.5, version: "t1" } }),
    );

    expect(note).toEqual({
      type: "sentence",
      fields: {
        Sentence: "Had I known, I&#39;d have come.",
        Translation: "知っていたら来た。",
        Grammar: "倒置<br>if の省略",
        Note: "",
        Source: "Book — Author",
        Provenance: "訳と解説: claude-opus-5-5",
      },
      tags: ["highlight2anki", "highlight2anki::sentence"],
    });
    expect(phrase.type).toBe("sentence");
    expect(phrase.tags).toEqual(["highlight2anki", "highlight2anki::phrase", "highlight2anki::needs-check"]);
  });

  test("gives the reason for no note", () => {
    expect(desiredNote(word({ withdrawal: "deletedFromSource" }))).toEqual({ status: "none", reason: "highlightDeleted" });
    expect(desiredNote(word({ withdrawal: "noLongerQualifies" }))).toEqual({
      status: "none",
      reason: "highlightNoLongerQualifies",
    });
    expect(desiredNote(word({ judgment: { kind: "skip", confidence: 0.9, version: "t1" } }))).toEqual({
      status: "none",
      reason: "judgedSkip",
    });
    expect(desiredNote(word({ lookup: { version: "t1", lookup: { status: "notFound" } } }))).toEqual({
      status: "none",
      reason: "notInDictionary",
    });
  });

  test("waits while a stage before has not caught up with the candidate's version", () => {
    expect(desiredNote(word({ judgment: null }))).toEqual({ status: "waiting" });
    expect(desiredNote(word({ version: "t2" }))).toEqual({ status: "waiting" });
    expect(desiredNote(word({ lookup: null }))).toEqual({ status: "waiting" });
    expect(desiredNote(word({ lookup: { version: "t0", lookup: found } }))).toEqual({ status: "waiting" });
    expect(desiredNote(sentence({ explanation: null }))).toEqual({ status: "waiting" });
  });
});

describe("planNotes", () => {
  test("makes a note for a candidate that has none", () => {
    expect(planNotes(word())).toEqual([{ type: "create", note: noteOf(word()) }]);
  });

  test("leaves an active note whose content is unchanged", () => {
    const note = noteOf(word());

    expect(planNotes(word({ notes: [registered("word", { status: "active" }, renderedKey(note))] }))).toEqual([]);
  });

  test("updates a note whose content changed, and restores a suspended one", () => {
    const changed = registered("word", { status: "active" });
    const suspended = registered("word", { status: "suspended", reason: "highlightNoLongerQualifies" }, renderedKey(noteOf(word())));

    expect(planNotes(word({ notes: [changed] }))).toEqual([{ type: "update", registered: changed, note: noteOf(word()) }]);
    expect(planNotes(word({ notes: [suspended] }))).toEqual([{ type: "update", registered: suspended, note: noteOf(word()) }]);
  });

  test("does not make again a note a person deleted in Anki", () => {
    expect(planNotes(word({ notes: [registered("word", { status: "deletedInAnki" })] }))).toEqual([]);
  });

  test("suspends the active notes of a candidate that should have none, with the reason", () => {
    const active = registered("word", { status: "active" });
    const alreadySuspended = registered("sentence", { status: "suspended", reason: "kindChanged" });

    expect(planNotes(word({ withdrawal: "deletedFromSource", notes: [active, alreadySuspended] }))).toEqual([
      { type: "suspend", registered: active, reason: "highlightDeleted" },
    ]);
  });

  test("a changed kind suspends the note of the old type and makes one of the new type", () => {
    const old = registered("word", { status: "active" });

    expect(planNotes(sentence({ notes: [old] }))).toEqual([
      { type: "suspend", registered: old, reason: "kindChanged" },
      { type: "create", note: noteOf(sentence()) },
    ]);
  });

  test("does nothing while waiting, even to an active note", () => {
    expect(planNotes(word({ lookup: null, notes: [registered("word", { status: "active" })] }))).toEqual([]);
  });
});

describe("mergeTags", () => {
  test("keeps a person's tags and replaces highlight2anki's own", () => {
    expect(
      mergeTags(["mine", "highlight2anki", "highlight2anki::needs-check", "highlight2anki-other"], ["highlight2anki", "highlight2anki::word"]),
    ).toEqual(["mine", "highlight2anki-other", "highlight2anki", "highlight2anki::word"]);
  });
});

describe("withSuspendedTag", () => {
  test("adds the reason's tag in place of an earlier one, keeping the rest", () => {
    expect(
      withSuspendedTag(["mine", "highlight2anki::word", "highlight2anki::suspended::kindChanged"], "highlightDeleted"),
    ).toEqual(["mine", "highlight2anki::word", "highlight2anki::suspended::highlightDeleted"]);
  });
});

describe("NOTE_TYPE_SPECS", () => {
  test("every field a note fills is a field of its type, and every field of the type is filled", () => {
    const notes = { word: noteOf(word()), sentence: noteOf(sentence()) };

    for (const type of NOTE_TYPES) {
      expect(Object.keys(notes[type].fields).toSorted()).toEqual([...NOTE_TYPE_SPECS[type].fields].toSorted());
    }
  });

  test("the templates refer only to fields of their type", () => {
    for (const type of NOTE_TYPES) {
      const { fields, front, back } = NOTE_TYPE_SPECS[type];
      const used = [...`${front}${back}`.matchAll(/\{\{[#/^]?([^}]+)\}\}/g)].map((m) => m[1]);
      expect(used.filter((name) => name !== "FrontSide" && !fields.includes(name!))).toEqual([]);
    }
  });
});
