import { Duration, Effect, Predicate, Schedule } from "effect";
import type { Failure } from "../shared/failure";

/** A failure worth retrying after a wait: the server was rate limiting or overloaded. */
export type Busy<Tag extends string> = Failure<Tag> & Readonly<{ retryAfterMs: number | null }>;

/** Builds Busy failures of one tag, reading how long to wait from the response. */
export const busy =
  <Tag extends string>(_tag: Tag) =>
  (
    message: string,
    response: Response,
  ): Busy<Tag> => ({ _tag, message, retryAfterMs: retryAfterMs(response) });

// Waits 1s, 2s, 4s, ... between retries, or as long as the server's Retry-After header asks.
const BUSY_RETRY_DELAYS = Schedule.exponential("1 second").pipe(
  Schedule.modifyDelay(({ input, duration }) =>
    Effect.succeed(hasRetryAfter(input) ? Duration.millis(input.retryAfterMs) : duration),
  ),
);

/** Retries `effect` up to `times` times while it fails with a Busy failure tagged `tag`. */
export const retryWhileBusy = <A, E>(
  effect: Effect.Effect<A, E>,
  tag: string,
  times: number,
): Effect.Effect<A, E> =>
  effect.pipe(Effect.retry({ times, while: (failure) => Predicate.isTagged(failure, tag), schedule: BUSY_RETRY_DELAYS }));

/** The response body as text, or "" when it cannot be read; for error messages. */
export const readText = (response: Response): Effect.Effect<string> =>
  Effect.tryPromise(() => response.text()).pipe(Effect.orElseSucceed(() => ""));

const retryAfterMs = (response: Response): number | null => {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
};

const hasRetryAfter = (value: unknown): value is Readonly<{ retryAfterMs: number }> =>
  Predicate.hasProperty(value, "retryAfterMs") && typeof value.retryAfterMs === "number";
