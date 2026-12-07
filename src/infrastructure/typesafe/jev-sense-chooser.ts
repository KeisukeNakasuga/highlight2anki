import { Config, Effect, Layer, pipe, Redacted } from "effect";
import { SenseChooser } from "../../application/ports";
import { askChoice, type JevOptions } from "./jev-client";

// Asks Jev which of a word's senses the highlight means, one Choice over the senses.

// A Choice takes up to 255 options (https://docs.typesafe.ai/primitives/choice.md). Dictionaries
// list common senses first, so a word with more keeps its first 255.
export const MAX_SENSES = 255;

export const jevSenseChooser = (apiKey: string, options: JevOptions = {}): SenseChooser => ({
  choose: (word, senses, content) => {
    const criteria: Readonly<Record<string, string>> = Object.fromEntries(
      [...senses.slice(0, MAX_SENSES).entries()].map(
        ([index, sense]) => [`s${index}`, `(${sense.partOfSpeech}) ${sense.definition}`] as const,
      ),
    );
    const keys = Object.keys(criteria);
    return pipe(
      askChoice(
        apiKey,
        {
          id: "sense",
          state: { word, note: content.note, source: { title: content.title, authors: content.authors } },
          instructions:
            "`word` was highlighted while reading `source`. Which sense of `word` did the reader most likely " +
            "meet there? `note` is the reader's own note on the highlight, if any.",
          criteria,
        },
        options,
      ),
      Effect.map(({ choice, confidence, model }) => ({ index: keys.indexOf(choice), confidence, model })),
    );
  },
});

/** Jev with the API key in TYPESAFE_API_KEY. */
export const jevSenseChooserLayer = Layer.effect(
  SenseChooser,
  Effect.map(Config.Redacted("TYPESAFE_API_KEY"), (apiKey) => jevSenseChooser(Redacted.value(apiKey))),
);
