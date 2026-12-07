import { Config, Effect, Layer, Option, Predicate, Redacted } from "effect";
import { Anki } from "../../application/ports";
import { DECKS, mergeTags, NOTE_TYPE_SPECS, withSuspendedTag } from "../../domain/anki-note";
import { errorMessage, failure, type Failure } from "../../shared/failure";
import { readText } from "../http";

// Anki desktop through AnkiConnect's API v1 (JSON-RPC 2.0), which Anki serves while it is running.
// https://github.com/FooSoft/anki-connect/blob/master/API_V1.md

export const DEFAULT_ENDPOINT = "http://127.0.0.1:8765/api/v1";

export type AnkiError = Failure<"AnkiError">;
const ankiError = failure("AnkiError");

/** AnkiConnect answered that something it was asked about does not exist. */
type AnkiNotFound = Failure<"AnkiNotFound">;
const ankiNotFound = failure("AnkiNotFound");

export type AnkiConnectOptions = Readonly<{
  endpoint: string;
  /** Sent as a Bearer token when AnkiConnect is set up with an apiKey. */
  apiKey: string | null;
  fetch?: typeof fetch;
}>;

/**
 * Calls one method and returns its result. Each call is its own HTTP request, so a fixed ID will do;
 * it must be there, since a request without one is a notification and gets no result.
 */
type Call = (
  method: string,
  params: Readonly<Record<string, unknown>>,
) => Effect.Effect<unknown, AnkiError | AnkiNotFound>;

const makeCall =
  ({ endpoint, apiKey, fetch: fetchFn = fetch }: AnkiConnectOptions): Call =>
  (method, params) =>
    Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () =>
          fetchFn(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(apiKey === null ? {} : { Authorization: `Bearer ${apiKey}` }),
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          }),
        catch: (thrown) =>
          ankiError(
            `Anki: ${method}: could not reach AnkiConnect at ${endpoint}; is Anki running with AnkiConnect? ` +
              `(${errorMessage(thrown)})`,
          ),
      });
      // Results and JSON-RPC errors come with 200; other statuses are rejections with an empty body.
      if (response.status === 401) {
        return yield* Effect.fail(ankiError(`Anki: ${method}: 401 Unauthorized; check ANKI_CONNECT_API_KEY`));
      }
      if (response.status !== 200) {
        const text = yield* readText(response);
        return yield* Effect.fail(ankiError(`Anki: ${method}: HTTP ${response.status} ${text.slice(0, 200)}`));
      }
      const body = yield* Effect.tryPromise((): Promise<unknown> => response.json()).pipe(
        Effect.orElseSucceed(() => null),
      );
      if (!isRecord(body)) return yield* Effect.fail(ankiError(`Anki: ${method}: unexpected response`));
      if (isRecord(body.error)) {
        const { code, message, data } = body.error;
        const type = isRecord(data) ? data.type : undefined;
        const described = `Anki: ${method}: ${String(message)} (${String(type ?? code)})`;
        return yield* Effect.fail(type === "notFound" ? ankiNotFound(described) : ankiError(described));
      }
      if (!("result" in body)) return yield* Effect.fail(ankiError(`Anki: ${method}: response has no result`));
      return body.result;
    });

export const ankiConnect = (options: AnkiConnectOptions): Anki => {
  const call = makeCall(options);

  // A note's tags and cards, or null when the note is not in Anki.
  const getNote = (noteId: string) =>
    Effect.gen(function* () {
      const note = yield* call("notes.get", { id: noteId }).pipe(
        Effect.catchTag("AnkiNotFound", () => Effect.succeed(null)),
      );
      if (note === null) return null;
      if (!isRecord(note) || !isStrings(note.tags) || !isStrings(note.cardIds)) {
        return yield* Effect.fail(ankiError(`Anki: notes.get: unexpected note ${JSON.stringify(note).slice(0, 200)}`));
      }
      return { tags: note.tags, cardIds: note.cardIds };
    });

  const setSuspended = (
    cardIds: readonly string[],
    suspended: boolean,
  ) =>
    Effect.gen(function* () {
      if (cardIds.length === 0) return;
      const result = yield* call("cards.setSuspended", { ids: cardIds, suspended });
      const failed = isRecord(result) && Array.isArray(result.items) ? result.items.filter((item) => isRecord(item) && "error" in item) : null;
      if (failed === null) return yield* Effect.fail(ankiError("Anki: cards.setSuspended: unexpected response"));
      if (failed.length > 0) {
        return yield* Effect.fail(ankiError(`Anki: cards.setSuspended: ${JSON.stringify(failed).slice(0, 300)}`));
      }
    });

  return {
    prepare: (noteTypes, decks) =>
      Effect.gen(function* () {
        const listed = yield* call("noteTypes.list", {});
        if (!Array.isArray(listed)) return yield* Effect.fail(ankiError("Anki: noteTypes.list: unexpected response"));
        const existing = new Set(listed.flatMap((item) => (isRecord(item) && typeof item.name === "string" ? [item.name] : [])));
        yield* Effect.forEach(
          noteTypes.filter((spec) => !existing.has(spec.name)),
          (spec) =>
            call("noteTypes.create", {
              name: spec.name,
              fields: spec.fields.map((name) => ({ name })),
              templates: [{ name: "Card 1", questionHtml: spec.front, answerHtml: spec.back }],
              css: spec.css,
            }),
          { discard: true },
        );
        // decks.create returns the deck that already has the name, so it is safe to repeat.
        yield* Effect.forEach(decks, (name) => call("decks.create", { name }), { discard: true });
      }).pipe(Effect.catchTag("AnkiNotFound", (notFound) => Effect.fail(ankiError(notFound.message)))),

    create: (note) =>
      Effect.gen(function* () {
        const created = yield* call("notes.create", {
          noteType: { name: NOTE_TYPE_SPECS[note.type].name },
          deck: { name: DECKS[note.type] },
          fields: note.fields,
          tags: note.tags,
          // Two highlights of the same word are two cards: each follows its own highlight.
          duplicates: { allow: true },
        });
        if (!isRecord(created) || typeof created.noteId !== "string") {
          return yield* Effect.fail(ankiError("Anki: notes.create: unexpected response"));
        }
        return created.noteId;
      }).pipe(Effect.catchTag("AnkiNotFound", (notFound) => Effect.fail(ankiError(notFound.message)))),

    update: (noteId, note) =>
      Effect.gen(function* () {
        const existing = yield* getNote(noteId);
        if (existing === null) return "missing" as const;
        yield* call("notes.update", { id: noteId, patch: { fields: note.fields, tags: mergeTags(existing.tags, note.tags) } });
        yield* setSuspended(existing.cardIds, false);
        return "updated" as const;
      }).pipe(Effect.catchTag("AnkiNotFound", (notFound) => Effect.fail(ankiError(notFound.message)))),

    suspend: (noteId, reason) =>
      Effect.gen(function* () {
        const existing = yield* getNote(noteId);
        if (existing === null) return "missing" as const;
        yield* call("notes.update", { id: noteId, patch: { tags: withSuspendedTag(existing.tags, reason) } });
        yield* setSuspended(existing.cardIds, true);
        return "suspended" as const;
      }).pipe(Effect.catchTag("AnkiNotFound", (notFound) => Effect.fail(ankiError(notFound.message)))),
  };
};

/** AnkiConnect at ANKI_CONNECT_URL (default: Anki's own address), with ANKI_CONNECT_API_KEY if set. */
export const ankiConnectLayer = Layer.effect(
  Anki,
  Effect.gen(function* () {
    const endpoint = yield* Config.NonEmptyString("ANKI_CONNECT_URL").pipe(Config.withDefault(DEFAULT_ENDPOINT));
    const apiKey = yield* Config.option(Config.Redacted("ANKI_CONNECT_API_KEY"));
    return ankiConnect({ endpoint, apiKey: Option.match(apiKey, { onNone: () => null, onSome: Redacted.value }) });
  }),
);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => Predicate.isObject(value) && !Array.isArray(value);

const isStrings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
