import { Effect } from "effect";
import { containsWord, type Example } from "../domain/word-lookup";
import type { Failure } from "../shared/failure";
import type { ExampleSentences } from "./ports";

/** Asks each source in turn and takes the first sentence found; later sources are not asked. */
export const firstExample = (...sources: readonly ExampleSentences[]): ExampleSentences => ({
  find: (word, sense) =>
    sources.reduce<Effect.Effect<Example | null, Failure<string>>>(
      (
        found,
        source,
      ) => Effect.flatMap(found, (example) => (example === null ? source.find(word, sense) : Effect.succeed(example))),
      Effect.succeed(null),
    ),
});

/**
 * The dictionary's own example for the sense, when one uses the word in exactly the form looked up:
 * the cloze blanks out that form, so an inflected one would not do.
 */
export const dictionaryExamples: ExampleSentences = {
  find: (word, sense) => {
    const text = sense.examples.find((example) => containsWord(example, word));
    return Effect.succeed(text === undefined ? null : { origin: "dictionary", text });
  },
};
