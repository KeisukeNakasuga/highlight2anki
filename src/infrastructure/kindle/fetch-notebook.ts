import { Effect } from "effect";
import type { Failure } from "../../shared/failure";
import {
  parseAnnotationsContinuation,
  parseAnnotationsPage,
  parseLibraryPage,
  type KindleBook,
  type KindleHighlight,
} from "./parse-notebook";

// Walks the whole Kindle notebook: every library page, then every page of every book's highlights.
// Requests go out one at a time, in the same order the notebook's own JavaScript sends them.

/** GETs a path on read.amazon.co.jp and returns the response body. */
export type NotebookGet = (path: string) => Effect.Effect<string, Failure<string>>;

export type KindleBookHighlights = Readonly<{
  book: KindleBook;
  highlights: readonly KindleHighlight[];
}>;

export const fetchNotebook = (get: NotebookGet): Effect.Effect<readonly KindleBookHighlights[], Failure<string>> =>
  Effect.gen(function* () {
    const html = yield* get("/notebook");
    const first = yield* Effect.fromResult(parseLibraryPage(html));
    const books = yield* fetchLibraryRest(get, first.books, first.nextPageToken);
    return yield* Effect.forEach(books, (book) => fetchBook(get, book));
  });

// Continuation pages repeat books already listed (the notebook's own JavaScript drops them too).
const fetchLibraryRest = (
  get: NotebookGet,
  books: readonly KindleBook[],
  token: string | null,
): Effect.Effect<readonly KindleBook[], Failure<string>> =>
  token === null
    ? Effect.succeed(uniqueByAsin(books))
    : Effect.gen(function* () {
        const html = yield* get(`/notebook?library=list&token=${token}&`);
        const page = yield* Effect.fromResult(parseLibraryPage(html));
        return yield* fetchLibraryRest(get, [...books, ...page.books], page.nextPageToken);
      });

const fetchBook = (get: NotebookGet, book: KindleBook): Effect.Effect<KindleBookHighlights, Failure<string>> =>
  Effect.gen(function* () {
    const html = yield* get(`/notebook?asin=${book.asin}&contentLimitState=&`);
    const first = yield* Effect.fromResult(parseAnnotationsPage(html));
    const highlights = yield* fetchHighlightsRest(
      get,
      book.asin,
      first.highlights,
      first.nextPageToken,
      first.contentLimitState,
    );
    return { book, highlights };
  });

const fetchHighlightsRest = (
  get: NotebookGet,
  asin: string,
  highlights: readonly KindleHighlight[],
  token: string | null,
  contentLimitState: string | null,
): Effect.Effect<readonly KindleHighlight[], Failure<string>> =>
  token === null
    ? Effect.succeed(highlights)
    : Effect.gen(function* () {
        const html = yield* get(`/notebook?asin=${asin}&token=${token}&contentLimitState=${contentLimitState ?? ""}&`);
        const page = yield* Effect.fromResult(parseAnnotationsContinuation(html));
        return yield* fetchHighlightsRest(
          get,
          asin,
          [...highlights, ...page.highlights],
          page.nextPageToken,
          page.contentLimitState,
        );
      });

const uniqueByAsin = (books: readonly KindleBook[]): readonly KindleBook[] =>
  books.filter((
    book,
    i,
  ) => books.findIndex((b) => b.asin === book.asin) === i);
