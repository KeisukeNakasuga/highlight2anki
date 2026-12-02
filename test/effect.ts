import { expect } from "bun:test";
import { Effect, Result } from "effect";
import type { Failure } from "../src/shared/failure";

/** Runs an effect and returns how it ended as a Result, so a test can compare it. */
export const run = <A, E>(effect: Effect.Effect<A, E>): Promise<Result.Result<A, E>> =>
  Effect.runPromise(Effect.result(effect));

/** Matches a failed Result whose failure message contains `text`, whatever the failure's tag. */
export const failedWith = <E extends Failure<string>>(text: string): Result.Result<never, E> =>
  Result.fail(expect.objectContaining({ message: expect.stringContaining(text) }) as E);

/** A failure for fakes to fail with. */
export const testFailure = (message: string): Failure<"TestFailure"> => ({ _tag: "TestFailure", message });
