import { Effect } from "effect";
import type { ExampleSentences } from "../../application/ports";
import { containsWord } from "../../domain/word-lookup";
import { askStrings, claudeError, type CreateMessage } from "./claude";

/** Claude writes an example sentence for the sense; it always has one. */
export const claudeExamples = (create: CreateMessage): ExampleSentences => ({
  find: (word, sense) =>
    Effect.gen(function* () {
      const { fields, model } = yield* askStrings(create, {
        label: `example for '${word}'`,
        system: "You write example sentences for English vocabulary flashcards.",
        prompt:
          `Write one natural English sentence that uses "${word}" in this sense: ` +
          `(${sense.partOfSpeech}) ${sense.definition}\n` +
          `Use "${word}" exactly as written here, not another form of it: it will be blanked out for a ` +
          "fill-in-the-blank card. Put the sentence in `sentence`.",
        keys: ["sentence"],
      });
      if (!containsWord(fields.sentence, word)) {
        return yield* Effect.fail(
          claudeError(`Claude: example for '${word}' does not use it as written: ${fields.sentence}`),
        );
      }
      return { origin: "generated", text: fields.sentence, model } as const;
    }),
});
