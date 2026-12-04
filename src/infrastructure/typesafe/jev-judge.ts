import { Config, Duration, Effect, Layer, Predicate, Redacted, Result, Schedule } from "effect";
import { Judge } from "../../application/ports";
import { CANDIDATE_KINDS, type CandidateKind, type Judgment } from "../../domain/judgment";
import { errorMessage, failure, type Failure } from "../../shared/failure";

// Asks TypeSafe's Jev (https://docs.typesafe.ai) for the type judgment through its HTTP API.
// Jev answers a Choice with the chosen option, a probability per option, and a confidence.

const ENDPOINT = "https://api.typesafe.ai/v1/systemone";
const QUESTION = "kind";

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

export type JevOptions = Readonly<{
  model?: string;
  fetch?: typeof fetch;
  /** How many times to retry a 429 or 529 before giving up. */
  retries?: number;
}>;

export type JevError = Failure<"JevError">;
const jevError = failure("JevError");

/** Jev answered 429 (rate limited) or 529 (overloaded): worth retrying after a wait. */
export type JevBusy = Failure<"JevBusy"> & Readonly<{ retryAfterMs: number | null }>;

// Waits 1s, 2s, 4s, ... between retries, or as long as Jev's Retry-After header asks.
const BUSY_RETRY_DELAYS = Schedule.exponential("1 second").pipe(
  Schedule.modifyDelay(({ input, duration }) =>
    Effect.succeed(isBusy(input) && input.retryAfterMs !== null ? Duration.millis(input.retryAfterMs) : duration),
  ),
);

export const jevJudge = (apiKey: string, options: JevOptions = {}): Judge => {
  const { model = "jev-latest", fetch: fetchFn = fetch, retries = 3 } = options;

  const judge: Judge["judge"] = (content) => {
    const body = JSON.stringify({
      model,
      state: {
        highlight: content.text,
        note: content.note,
        source: { title: content.title, authors: content.authors },
      },
      questions: {
        [QUESTION]: {
          type: "choice",
          instructions: "What kind of English study item is `highlight`? `note` and `source` are only context.",
          criteria: CRITERIA,
        },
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
          response.status === 429 || response.status === 529
            ? { _tag: "JevBusy" as const, message, retryAfterMs: retryAfterMs(response) }
            : jevError(message),
        );
      }
      const json = yield* Effect.tryPromise((): Promise<unknown> => response.json()).pipe(
        Effect.orElseSucceed(() => null),
      );
      return yield* Effect.fromResult(parseJudgment(json));
    });
    return send.pipe(
      Effect.retry({ times: retries, while: (failure) => isBusy(failure), schedule: BUSY_RETRY_DELAYS }),
    );
  };
  return { judge };
};

/** Jev with the API key in TYPESAFE_API_KEY. */
export const jevJudgeLayer = Layer.effect(
  Judge,
  Effect.map(Config.Redacted("TYPESAFE_API_KEY"), (apiKey) => jevJudge(Redacted.value(apiKey))),
);

const readText = (response: Response): Effect.Effect<string> =>
  Effect.tryPromise(() => response.text()).pipe(Effect.orElseSucceed(() => ""));

const retryAfterMs = (response: Response): number | null => {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
};

const isBusy = (value: unknown): value is JevBusy => Predicate.isTagged(value, "JevBusy");

const parseJudgment = (body: unknown): Result.Result<Judgment, JevError> => {
  const unexpected = Result.fail(jevError(`Jev: unexpected response: ${JSON.stringify(body)?.slice(0, 500)}`));
  if (!isRecord(body) || typeof body.model !== "string" || !isRecord(body.answers)) return unexpected;
  const answer = body.answers[QUESTION];
  if (!isRecord(answer) || answer.type !== "choice" || !isKind(answer.choice)) return unexpected;
  if (typeof answer.confidence !== "number" || !isRecord(answer.probabilities)) return unexpected;
  const probabilities = answer.probabilities;
  if (!CANDIDATE_KINDS.every((kind) => typeof probabilities[kind] === "number")) return unexpected;

  return Result.succeed({
    kind: answer.choice,
    confidence: answer.confidence,
    probabilities: Object.fromEntries(CANDIDATE_KINDS.map((kind) => [kind, probabilities[kind] as number])) as Record<
      CandidateKind,
      number
    >,
    model: body.model,
  });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isKind = (value: unknown): value is CandidateKind =>
  typeof value === "string" && (CANDIDATE_KINDS as readonly string[]).includes(value);
