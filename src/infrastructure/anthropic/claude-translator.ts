import { Effect, Layer, pipe } from "effect";
import { Translator } from "../../application/ports";
import { askStrings, ClaudeMessages, type CreateMessage } from "./claude";

/** Claude translates the example sentence and glosses the word, into Japanese. */
export const claudeTranslator = (create: CreateMessage): Translator => ({
  translate: ({ word, sense, sentence }) =>
    pipe(
      askStrings(create, {
        label: `translation for '${word}'`,
        system: "You translate English into Japanese for a Japanese reader's vocabulary flashcards.",
        prompt:
          `Word: "${word}"\n` +
          `Sense: (${sense.partOfSpeech}) ${sense.definition}\n` +
          `Sentence: ${sentence}\n\n` +
          "Put a natural Japanese translation of the sentence in `sentence_ja`, and the word's meaning in this " +
          "sense, in a few Japanese words as a dictionary would give it, in `gloss_ja`.",
        keys: ["sentence_ja", "gloss_ja"],
      }),
      Effect.map(({ fields, model }) => ({ sentence: fields.sentence_ja, gloss: fields.gloss_ja, model })),
    ),
});

export const claudeTranslatorLayer = Layer.effect(
  Translator,
  Effect.map(ClaudeMessages, (create) => claudeTranslator(create)),
);
