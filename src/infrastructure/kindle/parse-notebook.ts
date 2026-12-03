import { load, type Cheerio, type CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";
import { Result } from "effect";
import { failure, type Failure } from "../../shared/failure";

// Parses HTML from the Kindle notebook (read.amazon.co.jp/notebook).
// GET /notebook returns both the first library page and the first book's annotations,
// so both parsers accept that page as well as their own continuation responses.

export type NotebookParseError = Failure<"NotebookParseError">;
const parseError = failure("NotebookParseError");

type Parsed<T> = Result.Result<T, NotebookParseError>;

export type KindleBook = Readonly<{
  asin: string;
  title: string;
  authors: string;
  /** YYYY-MM-DD */
  lastAnnotatedOn: string;
}>;

export type LibraryPage = Readonly<{
  books: readonly KindleBook[];
  nextPageToken: string | null;
}>;

export type KindleHighlight = Readonly<{
  /** Opaque ID Amazon assigns to the annotation; stable across fetches. */
  id: string;
  location: number;
  /** Suffix of the kp-notebook-highlight-<color> class, e.g. "blue". */
  color: string;
  text: string;
  note: string | null;
}>;

/** What GET /notebook?asin=&token=&contentLimitState= returns: bare highlight rows without the book's ASIN. */
export type AnnotationsContinuation = Readonly<{
  highlights: readonly KindleHighlight[];
  nextPageToken: string | null;
  /** Opaque value the next continuation request must send back. */
  contentLimitState: string | null;
}>;

export type AnnotationsPage = AnnotationsContinuation & Readonly<{ asin: string }>;

type Node = Cheerio<AnyNode>;

const AUTHOR_PREFIX = /^著者:\s*/;
const HIGHLIGHT_COLOR = /\bkp-notebook-highlight-([a-z]+)\b/;
const JAPANESE_DATE = /^(\d{4})年(\d{1,2})月(\d{1,2})日/;
const EMPTY_ANNOTATIONS_PLACEHOLDER = "empty-annotations-pane";

export const parseLibraryPage = (html: string): Parsed<LibraryPage> => {
  const $ = load(html);
  return Result.map(Result.all(nodes($, ".kp-notebook-library-each-book").map(parseBook)), (books) => ({
    books,
    nextPageToken: inputValue($(".kp-notebook-library-next-page-start")),
  }));
};

export const parseAnnotationsPage = (html: string): Parsed<AnnotationsPage> => {
  const $ = load(html);
  return Result.flatMap(required(inputValue($("#kp-notebook-annotations-asin")), "annotations page without an ASIN"), (asin) =>
    Result.map(parseAnnotationRows($, "#kp-notebook-annotations > div"), (continuation) => ({ asin, ...continuation })),
  );
};

export const parseAnnotationsContinuation = (html: string): Parsed<AnnotationsContinuation> => {
  const $ = load(html);
  return parseAnnotationRows($, "body > div");
};

const parseAnnotationRows = ($: CheerioAPI, rowSelector: string): Parsed<AnnotationsContinuation> =>
  Result.map(
    Result.all(
      nodes($, rowSelector)
        .filter((row) => row.attr("id") !== EMPTY_ANNOTATIONS_PLACEHOLDER)
        .map(parseHighlight),
    ),
    (highlights) => ({
      highlights,
      nextPageToken: inputValue($(".kp-notebook-annotations-next-page-start")),
      contentLimitState: inputValue($(".kp-notebook-content-limit-state").last()),
    }),
  );

const parseBook = (book: Node): Parsed<KindleBook> =>
  Result.flatMap(required(book.attr("id"), "book row without an id"), (asin) =>
    Result.map(parseJapaneseDate(inputValue(book.find(`#kp-notebook-annotated-date-${asin}`)) ?? ""), (lastAnnotatedOn) => ({
      asin,
      title: text(book.find("h2")),
      authors: text(book.find("p")).replace(AUTHOR_PREFIX, ""),
      lastAnnotatedOn,
    })),
  );

const parseHighlight = (row: Node): Parsed<KindleHighlight> =>
  Result.flatMap(required(row.attr("id"), "annotation row without an id"), (id) =>
    Result.flatMap(highlightColor(row, id), (color) =>
      Result.map(highlightLocation(row, id), (location) => ({
        id,
        location,
        color,
        text: text(row.find("#highlight")),
        note: text(row.find("#note")) || null,
      })),
    ),
  );

const highlightColor = (row: Node, id: string): Parsed<string> =>
  required(HIGHLIGHT_COLOR.exec(row.find(".kp-notebook-highlight").attr("class") ?? "")?.[1], `no highlight color in row ${id}`);

const highlightLocation = (row: Node, id: string): Parsed<number> =>
  Result.flatMap(required(inputValue(row.find("#kp-annotation-location")), `no location in row ${id}`), (value) =>
    Number.isInteger(Number(value)) ? Result.succeed(Number(value)) : fail(`location "${value}" is not an integer in row ${id}`),
  );

const parseJapaneseDate = (value: string): Parsed<string> => {
  const [, year, month, day] = JAPANESE_DATE.exec(value) ?? [];
  return year && month && day
    ? Result.succeed(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`)
    : fail(`unrecognised date "${value}"`);
};

const nodes = ($: CheerioAPI, selector: string): readonly Node[] =>
  $(selector)
    .toArray()
    .map((el) => $(el));

const text = (node: Node): string => node.text().trim();

const inputValue = (node: Node): string | null => {
  const value = node.first().val();
  return typeof value === "string" && value !== "" ? value : null;
};

const fail = (message: string): Parsed<never> => Result.fail(parseError(`Kindle notebook: ${message}`));

const required = <T>(value: T | null | undefined, message: string): Parsed<NonNullable<T>> =>
  Result.fromNullishOr(value, () => parseError(`Kindle notebook: ${message}`));
