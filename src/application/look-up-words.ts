import { Effect, pipe } from "effect";
import type { SourceName } from "../domain/archive";
import type { CandidateContent } from "../domain/card-candidate";
import {
  candidatesToLookUp,
  headword,
  lookupNeedsCheck,
  SINGLE_SENSE,
  type Sense,
  type SenseChoice,
  type WordLookup,
} from "../domain/word-lookup";
import { failure, type Failure } from "../shared/failure";
import { Dictionary, ExampleSentences, SenseChooser, Translator, WordLookupStore } from "./ports";

export type LookUpSummary = Readonly<{
  lookedUp: number;
  found: number;
  /** Not in the dictionary; not looked up again until the candidate changes. */
  notFound: number;
  /** The words looked up as written that the dictionary did not have, so they get no card. */
  notFoundWords: readonly string[];
  /** Found, but the sense was chosen below the confidence threshold. */
  needsCheck: number;
  /** Found with an example sentence written by a model rather than taken from the dictionary. */
  generatedExamples: number;
  /** Still needing a lookup after this run. */
  waiting: number;
}>;

type LookUpServices = Dictionary | SenseChooser | ExampleSentences | Translator;

const lookupError = failure("LookupError");

/**
 * Looks up up to `limit` word candidates of one source that need it, one at a time, saving each
 * lookup as soon as it is made. Stops at the first failure; the lookups saved before it are kept.
 */
export const lookUpWords = (
  source: SourceName,
  limit: number,
  now: string,
): Effect.Effect<LookUpSummary, Failure<string>, LookUpServices | WordLookupStore> =>
  Effect.gen(function* () {
    const lookups = yield* WordLookupStore;

    const candidates = yield* lookups.loadLookupable(source);
    const backlog = candidatesToLookUp(candidates);
    const made = yield* Effect.forEach(backlog.slice(0, limit), (candidate, lookedUpBefore) =>
      pipe(
        lookUpWord(candidate.content),
        Effect.tap((lookup) => lookups.save(source, candidate, lookup, now)),
        Effect.map((lookup) => ({ word: headword(candidate.content.text), lookup })),
        Effect.mapError((failure) => ({
          ...failure,
          message: `${failure.message} (candidate ${candidate.externalId}; ${lookedUpBefore} looked up before it)`,
        })),
      ),
    );
    return summarize(made, backlog.length);
  });

const lookUpWord = (content: CandidateContent): Effect.Effect<WordLookup, Failure<string>, LookUpServices> =>
  Effect.gen(function* () {
    const dictionary = yield* Dictionary;
    const examples = yield* ExampleSentences;
    const translator = yield* Translator;

    const word = headword(content.text);
    const entry = yield* dictionary.lookup(word);
    if (entry === null || entry.senses.length === 0) return { status: "notFound" } as const;

    const choice = yield* chooseSense(word, entry.senses, content);
    const sense = entry.senses[choice.index];
    if (sense === undefined) {
      return yield* Effect.fail(lookupError(`sense ${choice.index} chosen for '${word}', which has ${entry.senses.length}`));
    }
    const example = yield* examples.find(word, sense);
    if (example === null) return yield* Effect.fail(lookupError(`no example sentence for '${word}'`));
    const translation = yield* translator.translate({ word, sense, sentence: example.text });

    return {
      status: "found",
      sense,
      senseConfidence: choice.confidence,
      example,
      translation,
      dictionarySource: entry.sourceUrls,
      models: {
        sense: choice.model,
        ...(example.origin === "generated" ? { example: example.model } : {}),
        translation: translation.model,
      },
    } as const;
  });

// With one sense there is nothing to choose, so no model is asked.
const chooseSense = (
  word: string,
  senses: readonly Sense[],
  content: CandidateContent,
): Effect.Effect<SenseChoice, Failure<string>, SenseChooser> =>
  senses.length === 1
    ? Effect.succeed({ index: 0, confidence: 1, model: SINGLE_SENSE })
    : Effect.flatMap(SenseChooser, (chooser) => chooser.choose(word, senses, content));

const summarize = (
  made: readonly Readonly<{ word: string; lookup: WordLookup }>[],
  backlog: number,
): LookUpSummary => {
  const lookups = made.map(({ lookup }) => lookup);
  return {
    lookedUp: lookups.length,
    found: lookups.filter((lookup) => lookup.status === "found").length,
    notFound: lookups.filter((lookup) => lookup.status === "notFound").length,
    notFoundWords: made.flatMap(({ word, lookup }) => (lookup.status === "notFound" ? [word] : [])),
    needsCheck: lookups.filter((lookup) => lookupNeedsCheck(lookup)).length,
    generatedExamples: lookups.filter((lookup) => lookup.status === "found" && lookup.example.origin === "generated")
      .length,
    waiting: backlog - lookups.length,
  };
};
