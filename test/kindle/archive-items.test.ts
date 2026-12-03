import { describe, expect, test } from "bun:test";
import { toArchiveItems } from "../../src/infrastructure/kindle/archive-items";
import type { KindleHighlight } from "../../src/infrastructure/kindle/parse-notebook";

const highlight = (id: string): KindleHighlight => ({ id, location: 1, color: "blue", text: `text ${id}`, note: null });
const book = (lastAnnotatedOn: string) => ({ asin: "B1", title: "Title", authors: "Author", lastAnnotatedOn });

describe("toArchiveItems", () => {
  test("one item per highlight, keyed by the Kindle ID, carrying the book", () => {
    const items = toArchiveItems([{ book: book("2020-01-01"), highlights: [highlight("h1"), highlight("h2")] }]);

    expect(items.map((i) => i.externalId)).toEqual(["h1", "h2"]);
    expect(JSON.parse(items[0]!.payload)).toEqual({
      book: { asin: "B1", title: "Title", authors: "Author" },
      highlight: highlight("h1"),
    });
  });

  test("a new highlight elsewhere in the book does not change the payload of the others", () => {
    const before = toArchiveItems([{ book: book("2020-01-01"), highlights: [highlight("h1")] }]);
    const after = toArchiveItems([{ book: book("2020-02-01"), highlights: [highlight("h1"), highlight("h2")] }]);

    expect(after[0]).toEqual(before[0]);
  });
});
