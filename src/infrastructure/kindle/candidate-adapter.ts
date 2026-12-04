import { Result } from "effect";
import type { ToCandidateContent } from "../../application/ports";
import { failure, type Failure } from "../../shared/failure";
import type { KindleArchivePayload } from "./archive-items";

// Only blue highlights are meant for study: Kindle is also used for Japanese books, and blue is the
// color reserved for English to learn.
const STUDY_COLOR = "blue";

export type AdapterError = Failure<"AdapterError">;
const adapterError = failure("AdapterError");

export const kindleCandidateContent: ToCandidateContent = (payload) => {
  const parsed = parsePayload(payload);
  if (parsed === null) {
    return Result.fail(adapterError(`Kindle adapter: unexpected archive payload: ${payload.slice(0, 200)}`));
  }
  const { book, highlight } = parsed;
  return Result.succeed(
    highlight.color === STUDY_COLOR
      ? { text: highlight.text, note: highlight.note, title: book.title, authors: book.authors, location: highlight.location }
      : null,
  );
};

const parsePayload = (payload: string): KindleArchivePayload | null => {
  try {
    const value: unknown = JSON.parse(payload);
    return isKindlePayload(value) ? value : null;
  } catch {
    return null;
  }
};

const isKindlePayload = (value: unknown): value is KindleArchivePayload => {
  if (typeof value !== "object" || value === null) return false;
  const { book, highlight } = value as Record<string, unknown>;
  if (typeof book !== "object" || book === null || typeof highlight !== "object" || highlight === null) return false;
  const b = book as Record<string, unknown>;
  const h = highlight as Record<string, unknown>;
  return (
    typeof b.title === "string" &&
    typeof b.authors === "string" &&
    typeof h.color === "string" &&
    typeof h.text === "string" &&
    typeof h.location === "number" &&
    (typeof h.note === "string" || h.note === null)
  );
};
