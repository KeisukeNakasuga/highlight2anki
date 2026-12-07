import { Effect, Layer, Result } from "effect";
import { Dictionary } from "../../application/ports";
import type { DictionaryEntry, Sense } from "../../domain/word-lookup";
import { errorMessage, failure, type Failure } from "../../shared/failure";
import { busy, readText, retryWhileBusy, type Busy } from "../http";

// The Free Dictionary API (https://dictionaryapi.dev), built from Wiktionary. It needs no key.

const ENDPOINT = "https://api.dictionaryapi.dev/api/v2/entries/en/";

export type FreeDictionaryOptions = Readonly<{
  fetch?: typeof fetch;
  /** How many times to retry a 429 or 5xx before giving up. */
  retries?: number;
}>;

export type DictionaryError = Failure<"DictionaryError">;
const dictionaryError = failure("DictionaryError");

/** The dictionary answered 429 or 5xx: worth retrying after a wait. */
export type DictionaryBusy = Busy<"DictionaryBusy">;
const dictionaryBusy = busy("DictionaryBusy");

export const freeDictionary = (options: FreeDictionaryOptions = {}): Dictionary => {
  const { fetch: fetchFn = fetch, retries = 3 } = options;

  const lookup: Dictionary["lookup"] = (word) => {
    const send = Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () => fetchFn(`${ENDPOINT}${encodeURIComponent(word)}`),
        catch: (thrown) => dictionaryError(`Free Dictionary: request failed: ${errorMessage(thrown)}`),
      });
      if (response.status === 404) return null;
      if (!response.ok) {
        const text = yield* readText(response);
        const message = `Free Dictionary: HTTP ${response.status} for '${word}': ${text.slice(0, 500)}`;
        return yield* Effect.fail(
          response.status === 429 || response.status >= 500
            ? dictionaryBusy(message, response)
            : dictionaryError(message),
        );
      }
      const json = yield* Effect.tryPromise((): Promise<unknown> => response.json()).pipe(
        Effect.orElseSucceed(() => null),
      );
      return yield* Effect.fromResult(parseEntries(word, json));
    });
    return retryWhileBusy(send, "DictionaryBusy", retries);
  };
  return { lookup };
};

export const freeDictionaryLayer = Layer.succeed(Dictionary, freeDictionary());

// The API answers a list of entries, one per etymology, each with meanings per part of speech and
// definitions under each. They are merged into one entry; senses keep the API's order.
const parseEntries = (
  word: string,
  body: unknown,
): Result.Result<DictionaryEntry, DictionaryError> => {
  if (!Array.isArray(body) || !body.every(isRecord)) {
    return Result.fail(dictionaryError(`Free Dictionary: unexpected response for '${word}': ${JSON.stringify(body)?.slice(0, 500)}`));
  }
  return Result.succeed({
    word,
    senses: body.flatMap((entry) => records(entry.meanings).flatMap((meaning) => senses(meaning))),
    sourceUrls: [...new Set(body.flatMap((entry) => strings(entry.sourceUrls)))],
  });
};

const senses = (meaning: Readonly<Record<string, unknown>>): readonly Sense[] => {
  const partOfSpeech = typeof meaning.partOfSpeech === "string" ? meaning.partOfSpeech : "";
  return records(meaning.definitions).flatMap((definition) =>
    typeof definition.definition === "string" && definition.definition.trim() !== ""
      ? [
          {
            partOfSpeech,
            definition: definition.definition,
            examples: typeof definition.example === "string" ? [definition.example] : [],
          },
        ]
      : [],
  );
};

const records = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
