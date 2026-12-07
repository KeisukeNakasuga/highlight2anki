import { Effect, Layer, pipe } from "effect";
import { SentenceExplainer } from "../../application/ports";
import { askStrings, ClaudeMessages, type CreateMessage } from "./claude";

/** Claude translates the highlight and explains its grammar, in Japanese. */
export const claudeExplainer = (create: CreateMessage): SentenceExplainer => ({
  explain: ({ text, note, title, authors }) =>
    pipe(
      askStrings(create, {
        label: `explanation for '${text.slice(0, 40)}'`,
        system:
          "You explain English passages to a Japanese reader learning English, for the back of their flashcards. " +
          "Write in Japanese.",
        prompt:
          `A passage the reader highlighted in "${title}" by ${authors}:\n${text}\n` +
          (note === null ? "" : `Their note on it: ${note}\n`) +
          "\nPut a natural Japanese translation of the passage in `translation_ja`. In `grammar_ja`, explain in " +
          "Japanese the grammar and usage a learner needs to read it: the sentence's structure, and any idiom, " +
          "construction or word that a dictionary alone would not make clear. Keep it to a few short points, " +
          "one per line, quoting the English each point is about. Leave out what any intermediate learner knows.",
        keys: ["translation_ja", "grammar_ja"],
      }),
      Effect.map(({ fields, model }) => ({ translation: fields.translation_ja, grammar: fields.grammar_ja, model })),
    ),
});

export const claudeExplainerLayer = Layer.effect(
  SentenceExplainer,
  Effect.map(ClaudeMessages, (create) => claudeExplainer(create)),
);
