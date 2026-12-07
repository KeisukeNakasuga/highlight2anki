import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { Anki, CardStore } from "../../src/application/ports";
import { registerCards } from "../../src/application/register-cards";
import {
  desiredNote,
  renderedKey,
  type CardMaterial,
  type NoteContent,
  type RegisteredNote,
  type SuspendReason,
} from "../../src/domain/anki-note";
import type { Failure } from "../../src/shared/failure";
import { failedWith, run, testFailure } from "../effect";

const sentence = (externalId: string, overrides: Partial<CardMaterial> = {}): CardMaterial => ({
  externalId,
  content: { text: externalId, note: null, title: "Book", authors: "Author", location: 1 },
  version: "t1",
  withdrawal: null,
  judgment: { kind: "sentence", confidence: 0.9, version: "t1" },
  lookup: null,
  explanation: { version: "t1", explanation: { translation: "訳", grammar: "文法", model: "claude-opus-5-5" } },
  notes: [],
  ...overrides,
});

const noteOf = (material: CardMaterial): NoteContent => {
  const desired = desiredNote(material);
  if (desired.status !== "note") throw new Error("no note");
  return desired.note;
};

// An Anki stand-in: notes in `missing` are gone, and creating the text "broken" fails.
const fakeAnki = (missing: readonly string[] = []) => {
  const calls: unknown[][] = [];
  let next = 1700;
  const anki: Anki = {
    prepare: (noteTypes, decks) =>
      Effect.sync(() => void calls.push(["prepare", noteTypes.map((spec) => spec.name), decks])),
    create: (note) =>
      note.fields.Sentence === "broken"
        ? Effect.fail<Failure<string>>(testFailure("Anki down"))
        : Effect.sync(() => {
            calls.push(["create", note.fields.Sentence]);
            next += 1;
            return String(next);
          }),
    update: (noteId) =>
      Effect.sync(() => {
        calls.push(["update", noteId]);
        return missing.includes(noteId) ? "missing" : "updated";
      }),
    suspend: (noteId, reason) =>
      Effect.sync(() => {
        calls.push(["suspend", noteId, reason]);
        return missing.includes(noteId) ? "missing" : "suspended";
      }),
  };
  return { anki, calls };
};

const fakeCards = (...materials: CardMaterial[]) => {
  const saved: [string, RegisteredNote, string][] = [];
  const store: CardStore = {
    loadMaterials: () => Effect.succeed(materials),
    saveNote: (
      _source,
      externalId,
      note,
      now,
    ) => Effect.sync(() => void saved.push([externalId, note, now])),
  };
  return { store, saved };
};

const runRegister = (
  anki: Anki,
  cards: CardStore,
  limit = 50,
) =>
  run(registerCards("kindle", limit, "t9").pipe(Effect.provideService(Anki, anki), Effect.provideService(CardStore, cards)));

const noneSuspended: Record<SuspendReason, number> = {
  highlightDeleted: 0,
  highlightNoLongerQualifies: 0,
  judgedSkip: 0,
  notInDictionary: 0,
  kindChanged: 0,
};

describe("registerCards", () => {
  test("prepares the note types and decks, then makes, updates and suspends notes, recording each", async () => {
    const active = (noteId: string, rendered = "old"): RegisteredNote => ({
      noteId,
      type: "sentence",
      rendered,
      state: { status: "active" },
    });
    const unchanged = sentence("unchanged");
    const cards = fakeCards(
      sentence("new"),
      sentence("changed", { notes: [active("1")] }),
      sentence("deleted", { withdrawal: "deletedFromSource", notes: [active("2")] }),
      { ...unchanged, notes: [active("3", renderedKey(noteOf(unchanged)))] },
      sentence("waiting", { explanation: null }),
    );
    const { anki, calls } = fakeAnki();

    const result = await runRegister(anki, cards.store);

    expect(result).toEqual(
      Result.succeed({
        registered: 3,
        created: 1,
        updated: 1,
        suspended: { ...noneSuspended, highlightDeleted: 1 },
        missingInAnki: 0,
        notReady: 1,
        waiting: 0,
      }),
    );
    expect(calls).toEqual([
      ["prepare", ["highlight2anki WORD", "highlight2anki SENT"], ["英単語(highlight2anki)", "センテンス(highlight2anki)"]],
      ["update", "1"],
      ["suspend", "2", "highlightDeleted"],
      ["create", "new"],
    ]);
    expect(cards.saved).toEqual([
      ["changed", { noteId: "1", type: "sentence", rendered: renderedKey(noteOf(sentence("changed"))), state: { status: "active" } }, "t9"],
      ["deleted", { ...active("2"), state: { status: "suspended", reason: "highlightDeleted" } }, "t9"],
      ["new", { noteId: "1701", type: "sentence", rendered: renderedKey(noteOf(sentence("new"))), state: { status: "active" } }, "t9"],
    ]);
  });

  test("records a note a person deleted in Anki, so it is not made again", async () => {
    const gone: RegisteredNote = { noteId: "1", type: "sentence", rendered: "old", state: { status: "active" } };
    const cards = fakeCards(sentence("s", { notes: [gone] }));

    const result = await runRegister(fakeAnki(["1"]).anki, cards.store);

    expect(result).toEqual(Result.succeed(expect.objectContaining({ updated: 0, missingInAnki: 1 })));
    expect(cards.saved).toEqual([["s", { ...gone, state: { status: "deletedInAnki" } }, "t9"]]);
  });

  test("brings at most the limit of candidates in line and reports how many still wait", async () => {
    const cards = fakeCards(sentence("a"), sentence("b"), sentence("c"));

    expect(await runRegister(fakeAnki().anki, cards.store, 2)).toEqual(
      Result.succeed(expect.objectContaining({ registered: 2, created: 2, waiting: 1 })),
    );
  });

  test("stops at the first failure, keeping what was recorded before it", async () => {
    const cards = fakeCards(sentence("a"), sentence("broken"), sentence("c"));

    expect(await runRegister(fakeAnki().anki, cards.store)).toEqual(failedWith("broken; 1 registered before it"));
    expect(cards.saved.map(([id]) => id)).toEqual(["a"]);
  });
});
