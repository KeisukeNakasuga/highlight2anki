import { Effect, Result } from "effect";
import { errorMessage, failure, type Failure } from "../../shared/failure";
import { busy, readText, retryWhileBusy, type Busy } from "../http";

// Asks TypeSafe's Jev (https://docs.typesafe.ai) one Choice question through its HTTP API.
// Jev answers a Choice with the chosen option, a probability per option, and a confidence.

const ENDPOINT = "https://api.typesafe.ai/v1/systemone";

export type JevOptions = Readonly<{
  model?: string;
  fetch?: typeof fetch;
  /** How many times to retry a 429 or 529 before giving up. */
  retries?: number;
}>;

export type JevError = Failure<"JevError">;
const jevError = failure("JevError");

/** Jev answered 429 (rate limited) or 529 (overloaded): worth retrying after a wait. */
export type JevBusy = Busy<"JevBusy">;
const jevBusy = busy("JevBusy");

export type ChoiceQuestion<Option extends string> = Readonly<{
  /** Names the question in the request and the answer; Jev never sees it. */
  id: string;
  /** What Jev reads to answer. */
  state: unknown;
  instructions: string;
  /** Each option and what it means, in the order Jev sees them. */
  criteria: Readonly<Record<Option, string>>;
}>;

export type ChoiceAnswer<Option extends string> = Readonly<{
  choice: Option;
  /** 0 to 1: how sure Jev is of `choice`. */
  confidence: number;
  probabilities: Readonly<Record<Option, number>>;
  /** The model that answered, as Jev reported it. */
  model: string;
}>;

export const askChoice = <Option extends string>(
  apiKey: string,
  question: ChoiceQuestion<Option>,
  options: JevOptions = {},
): Effect.Effect<ChoiceAnswer<Option>, JevError | JevBusy> => {
  const { model = "jev-latest", fetch: fetchFn = fetch, retries = 3 } = options;
  const body = JSON.stringify({
    model,
    state: question.state,
    questions: {
      [question.id]: { type: "choice", instructions: question.instructions, criteria: question.criteria },
    },
  });

  const send = Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: () =>
        fetchFn(ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body,
        }),
      catch: (thrown) => jevError(`Jev: request failed: ${errorMessage(thrown)}`),
    });
    if (response.status === 401) return yield* Effect.fail(jevError("Jev: 401 Unauthorized; check TYPESAFE_API_KEY"));
    if (!response.ok) {
      const text = yield* readText(response);
      const message = `Jev: HTTP ${response.status}: ${text.slice(0, 500)}`;
      return yield* Effect.fail(
        response.status === 429 || response.status === 529 ? jevBusy(message, response) : jevError(message),
      );
    }
    const json = yield* Effect.tryPromise((): Promise<unknown> => response.json()).pipe(
      Effect.orElseSucceed(() => null),
    );
    return yield* Effect.fromResult(parseChoice(json, question));
  });
  return retryWhileBusy(send, "JevBusy", retries);
};

const parseChoice = <Option extends string>(
  body: unknown,
  question: ChoiceQuestion<Option>,
): Result.Result<ChoiceAnswer<Option>, JevError> => {
  const unexpected = Result.fail(jevError(`Jev: unexpected response: ${JSON.stringify(body)?.slice(0, 500)}`));
  const options = Object.keys(question.criteria) as Option[];
  if (!isRecord(body) || typeof body.model !== "string" || !isRecord(body.answers)) return unexpected;
  const answer = body.answers[question.id];
  if (!isRecord(answer) || answer.type !== "choice") return unexpected;
  const choice = options.find((option) => option === answer.choice);
  if (choice === undefined || typeof answer.confidence !== "number" || !isRecord(answer.probabilities)) {
    return unexpected;
  }
  const probabilities = answer.probabilities;
  if (!options.every((option) => typeof probabilities[option] === "number")) return unexpected;

  return Result.succeed({
    choice,
    confidence: answer.confidence,
    probabilities: Object.fromEntries(options.map((option) => [option, probabilities[option] as number])) as Record<
      Option,
      number
    >,
    model: body.model,
  });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
