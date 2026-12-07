import { Config, Effect, Layer, pipe, Redacted } from "effect";
import { Judge } from "../../application/ports";
import type { CandidateKind } from "../../domain/judgment";
import { askChoice, type JevOptions } from "./jev-client";

// Asks Jev for the type judgment, one Choice over the four kinds.

// Jev reads instructions literally and leans toward options listed first (docs: Model jaggedness),
// so each option spells out its boundary. Keys are the CandidateKinds, in their declared order.
const CRITERIA: Readonly<Record<CandidateKind, string>> = {
  word:
    "`highlight` is one English word, phrasal verb, or idiom that a dictionary lists as its own entry, " +
    "such as 'serendipity', 'give up', or 'in the wake of'.",
  phrase:
    "`highlight` is English but neither a full sentence nor a dictionary entry: a noun phrase or other " +
    "fragment, such as 'an air of quiet desperation'.",
  sentence: "`highlight` is an English sentence or clause, with a subject and a verb.",
  skip:
    "`highlight` is not English to study: it is mostly Japanese or another language, or it does not make " +
    "sense on its own.",
};

export const jevJudge = (apiKey: string, options: JevOptions = {}): Judge => ({
  judge: (content) =>
    pipe(
      askChoice(
        apiKey,
        {
          id: "kind",
          state: {
            highlight: content.text,
            note: content.note,
            source: { title: content.title, authors: content.authors },
          },
          instructions: "What kind of English study item is `highlight`? `note` and `source` are only context.",
          criteria: CRITERIA,
        },
        options,
      ),
      Effect.map(({ choice, confidence, probabilities, model }) => ({ kind: choice, confidence, probabilities, model })),
    ),
});

/** Jev with the API key in TYPESAFE_API_KEY. */
export const jevJudgeLayer = Layer.effect(
  Judge,
  Effect.map(Config.Redacted("TYPESAFE_API_KEY"), (apiKey) => jevJudge(Redacted.value(apiKey))),
);
