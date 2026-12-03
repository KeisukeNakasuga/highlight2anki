import { Effect } from "effect";
import type { SourceItems } from "../../application/ports";
import type { ArchiveItem } from "../../domain/archive";
import { fetchNotebook, type KindleBookHighlights, type NotebookGet } from "./fetch-notebook";
import type { KindleBook, KindleHighlight } from "./parse-notebook";

/** What the archive keeps for one Kindle highlight: the highlight and the book it belongs to. */
export type KindleArchivePayload = Readonly<{
  // lastAnnotatedOn is left out: it moves whenever the book gets a new highlight, which would
  // make every other highlight of the book look changed.
  book: Omit<KindleBook, "lastAnnotatedOn">;
  highlight: KindleHighlight;
}>;

export const toArchiveItems = (notebook: readonly KindleBookHighlights[]): readonly ArchiveItem[] =>
  notebook.flatMap(({ book: { lastAnnotatedOn: _, ...book }, highlights }) =>
    highlights.map((highlight) => ({
      externalId: highlight.id,
      payload: JSON.stringify({ book, highlight } satisfies KindleArchivePayload),
    })),
  );

/** The Kindle notebook as a source of items, read through `get`. */
export const kindleSourceItems = (get: NotebookGet): SourceItems => ({
  fetchItems: () => Effect.map(fetchNotebook(get), (notebook) => toArchiveItems(notebook)),
});
