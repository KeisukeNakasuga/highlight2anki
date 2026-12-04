import { describe, expect, test } from "bun:test";
import { Result } from "effect";
import { toArchiveItems } from "../../src/infrastructure/kindle/archive-items";
import { kindleCandidateContent } from "../../src/infrastructure/kindle/candidate-adapter";
import type { KindleHighlight } from "../../src/infrastructure/kindle/parse-notebook";

const payloadOf = (highlight: KindleHighlight) =>
  toArchiveItems([
    { book: { asin: "B1", title: "Title", authors: "Author", lastAnnotatedOn: "2020-01-01" }, highlights: [highlight] },
  ])[0]!.payload;

const highlight = (color: string): KindleHighlight => ({ id: "h1", location: 42, color, text: "serendipity", note: "a note" });

describe("kindleCandidateContent", () => {
  test("a blue highlight becomes candidate content, citing the book and location", () => {
    expect(kindleCandidateContent(payloadOf(highlight("blue")))).toEqual(
      Result.succeed({ text: "serendipity", note: "a note", title: "Title", authors: "Author", location: 42 }),
    );
  });

  test("highlights of other colors are not meant for study", () => {
    for (const color of ["yellow", "pink", "orange"]) {
      expect(kindleCandidateContent(payloadOf(highlight(color)))).toEqual(Result.succeed(null));
    }
  });

  test("errs on a payload that is not a Kindle highlight", () => {
    expect(Result.isFailure(kindleCandidateContent("not json"))).toBe(true);
    expect(Result.isFailure(kindleCandidateContent(JSON.stringify({ book: {}, highlight: {} })))).toBe(true);
  });
});
