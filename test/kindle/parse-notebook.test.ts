import { describe, expect, test } from "bun:test";
import { Result } from "effect";
import {
  parseAnnotationsContinuation,
  parseAnnotationsPage as parseAnnotationsResult,
  parseLibraryPage as parseLibraryResult,
} from "../../src/infrastructure/kindle/parse-notebook";
import { failedWith } from "../effect";

// Fixtures are real notebook pages anonymized by scripts/anonymize-kindle-fixtures.ts.
const fixture = (name: string) => Bun.file(`${import.meta.dir}/../fixtures/kindle/${name}`).text();

const parseLibraryPage = (html: string) => Result.getOrThrow(parseLibraryResult(html));
const parseAnnotationsPage = (html: string) => Result.getOrThrow(parseAnnotationsResult(html));

describe("parseLibraryPage", () => {
  test("reads every book on the first page of /notebook", async () => {
    const page = parseLibraryPage(await fixture("notebook-root.html"));

    expect(page.books.map((b) => b.asin)).toEqual([
      "B0FAKE0003",
      "B0FAKE0004",
      "B0FAKE0001",
      "B0FAKE0005",
      "B0FAKE0006",
      "B0FAKE0007",
      "B0FAKE0008",
      "B0FAKE0009",
    ]);
    expect(page.books[0]).toEqual({
      asin: "B0FAKE0003",
      title: "Book title 1",
      authors: "Author 1",
      lastAnnotatedOn: "2020-01-01",
    });
    expect(page.books[7]?.lastAnnotatedOn).toBe("2020-01-08");
    expect(page.nextPageToken).toBe("FAKE_NEXT_PAGE_TOKEN");
  });

  test("reads a continuation page fetched with ?library=list&token=", async () => {
    const page = parseLibraryPage(await fixture("notebook-library-page.html"));

    expect(page.books).toEqual([
      { asin: "B0FAKE0002", title: "Book title 1", authors: "Author 1", lastAnnotatedOn: "2020-01-01" },
    ]);
    expect(page.nextPageToken).toBe("FAKE_NEXT_PAGE_TOKEN");
  });

  test("an empty token input means there is no next page", () => {
    const html = `<input type="hidden" name="" class="kp-notebook-library-next-page-start"/>`;
    expect(parseLibraryPage(html)).toEqual({ books: [], nextPageToken: null });
  });
});

describe("parseAnnotationsPage", () => {
  test("reads every highlight of one book", async () => {
    const page = parseAnnotationsPage(await fixture("notebook-annotations.html"));

    expect(page.asin).toBe("B0FAKE0001");
    expect(page.highlights).toHaveLength(25);
    expect(page.highlights[0]).toEqual({
      id: Buffer.from("ACCOUNT000000:B0FAKE0001:14195:HIGHLIGHT:a00000000-0000-0000-0000-000000000001").toString(
        "base64",
      ),
      location: 95,
      color: "blue",
      text: "word1",
      note: null,
    });
    expect(page.highlights.at(-1)).toMatchObject({ location: 236, color: "orange", text: "word25" });
    expect(new Set(page.highlights.map((h) => h.id)).size).toBe(25);
    expect(page.nextPageToken).toBeNull();
  });

  test("reads the highlights embedded in /notebook and skips the empty-state placeholder", async () => {
    const page = parseAnnotationsPage(await fixture("notebook-root.html"));

    expect(page.asin).toBe("B0FAKE0003");
    expect(page.highlights).toHaveLength(32);
    expect(page.highlights[0]).toMatchObject({
      location: 190,
      color: "green",
      text: "Highlighted sentence number 1.",
      note: null,
    });
    expect(page.highlights.at(-1)).toMatchObject({ location: 1267, color: "orange" });
  });

  test("passes on the content limit state the next continuation request must send", async () => {
    const page = parseAnnotationsPage(await fixture("notebook-annotations.html"));
    expect(page.contentLimitState).toBe("FAKE_CONTENT_LIMIT_STATE");
  });

  test("returns an error for an annotation row it does not recognise", () => {
    const html = `
      <input type="hidden" id="kp-notebook-annotations-asin" value="B000000000"/>
      <div id="kp-notebook-annotations"><div id="SOMETHINGNEW" class="a-row"><span>?</span></div></div>`;
    expect(parseAnnotationsResult(html)).toEqual(failedWith("SOMETHINGNEW"));
  });

  test("returns an error when a highlight row has no location", () => {
    const html = `
      <input type="hidden" id="kp-notebook-annotations-asin" value="B000000000"/>
      <div id="kp-notebook-annotations"><div id="ROW1" class="a-row">
        <div class="kp-notebook-highlight kp-notebook-highlight-blue"><span id="highlight">word</span></div>
      </div></div>`;
    expect(parseAnnotationsResult(html)).toEqual(failedWith("no location in row ROW1"));
  });

  test("returns an error for a page without an ASIN", () => {
    expect(parseAnnotationsResult("<div></div>")).toEqual(failedWith("ASIN"));
  });
});

describe("parseAnnotationsContinuation", () => {
  test("reads the bare highlight rows of a ?asin=&token= response", async () => {
    const page = Result.getOrThrow(parseAnnotationsContinuation(await fixture("notebook-annotations-continuation.html")));

    expect(page.highlights).toHaveLength(23);
    expect(page.highlights[0]).toEqual({
      id: Buffer.from("ACCOUNT000000:B0FAKE0002:235208:HIGHLIGHT:a00000000-0000-0000-0000-000000000001").toString(
        "base64",
      ),
      location: 1569,
      color: "yellow",
      text: "Highlighted sentence number 1.",
      note: null,
    });
    expect(page.highlights.at(-1)).toMatchObject({ location: 2119 });
    expect(page.nextPageToken).toBeNull();
    expect(page.contentLimitState).toBe("FAKE_CONTENT_LIMIT_STATE");
  });

  test("keeps highlights Amazon cannot display, with empty text", async () => {
    const page = Result.getOrThrow(parseAnnotationsContinuation(await fixture("notebook-annotations-continuation.html")));

    expect(page.highlights.filter((h) => h.text === "").map((h) => h.location)).toEqual([1973, 1976]);
  });
});

describe("parseLibraryPage errors", () => {
  test("returns an error for a date it cannot read", () => {
    const html = `
      <div id="B000000000" class="kp-notebook-library-each-book">
        <h2>t</h2><p>著者: a</p><input type="hidden" id="kp-notebook-annotated-date-B000000000" value="December 2, 2026"/>
      </div>`;
    expect(parseLibraryResult(html)).toEqual(failedWith('"December 2, 2026"'));
  });
});
