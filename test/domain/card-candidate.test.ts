import { describe, expect, test } from "bun:test";
import type { ArchivedItem } from "../../src/domain/archive";
import {
  adaptedItem,
  diffCandidates,
  type AdaptedCandidate,
  type AdaptedItem,
  type CandidateContent,
  type StoredCandidate,
} from "../../src/domain/card-candidate";

const content = (text: string, overrides: Partial<CandidateContent> = {}): CandidateContent => ({
  text,
  note: null,
  title: "Title",
  authors: "Author",
  location: 1,
  ...overrides,
});
const archived = (externalId: string, deletedAt: string | null = null): ArchivedItem => ({
  externalId,
  payload: "{}",
  deletedAt,
});
const qualifies = (
  externalId: string,
  c = content(`text ${externalId}`),
): AdaptedCandidate => ({ externalId, content: c });
const rejected = (externalId: string): AdaptedItem => ({ externalId, content: null });
const stored = (externalId: string, c = content(`text ${externalId}`), withdrawnAt: string | null = null): StoredCandidate => ({
  externalId,
  content: c,
  withdrawnAt,
});

describe("adaptedItem", () => {
  test("keeps what the adapter accepted", () => {
    expect(adaptedItem(archived("a"), content("word"))).toEqual(qualifies("a", content("word")));
  });

  test("an item the adapter rejected is not a candidate", () => {
    expect(adaptedItem(archived("a"), null)).toEqual(rejected("a"));
  });

  test("an item gone from its source is not a candidate", () => {
    expect(adaptedItem(archived("a", "t1"), content("word"))).toEqual(rejected("a"));
  });

  test("an item with no text is not a candidate", () => {
    expect(adaptedItem(archived("a"), content(" "))).toEqual(rejected("a"));
  });
});

describe("diffCandidates", () => {
  test("sorts items into created, updated and withdrawn, leaving the rest alone", () => {
    const changes = diffCandidates(
      "kindle",
      [stored("same"), stored("edited", content("old")), stored("dropped")],
      [qualifies("same"), qualifies("edited", content("new")), qualifies("new"), rejected("dropped"), rejected("never")],
    );

    expect(changes).toEqual({
      source: "kindle",
      created: [qualifies("new")],
      updated: [qualifies("edited", content("new"))],
      withdrawn: ["dropped"],
    });
  });

  test("a change to any part of the content counts, not only the text", () => {
    const before = content("word");
    const changes = diffCandidates(
      "kindle",
      [stored("note", before), stored("title", before), stored("authors", before), stored("location", before)],
      [
        qualifies("note", { ...before, note: "a note" }),
        qualifies("title", { ...before, title: "Other" }),
        qualifies("authors", { ...before, authors: "Other" }),
        qualifies("location", { ...before, location: 2 }),
      ],
    );

    expect(changes.updated.map((c) => c.externalId)).toEqual(["note", "title", "authors", "location"]);
  });

  test("a withdrawn candidate that qualifies again is updated, even with the same content", () => {
    const changes = diffCandidates("kindle", [stored("back", content("word"), "t1")], [qualifies("back", content("word"))]);

    expect(changes).toMatchObject({ created: [], updated: [qualifies("back", content("word"))], withdrawn: [] });
  });

  test("a candidate already withdrawn is not withdrawn again", () => {
    const changes = diffCandidates("kindle", [stored("gone", content("word"), "t1")], [rejected("gone")]);

    expect(changes.withdrawn).toEqual([]);
  });
});
