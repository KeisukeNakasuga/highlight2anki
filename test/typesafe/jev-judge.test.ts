import { describe, expect, test } from "bun:test";
import { Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";
import type { JevOptions } from "../../src/infrastructure/typesafe/jev-client";
import { jevJudge } from "../../src/infrastructure/typesafe/jev-judge";
import { failedWith, run } from "../effect";

const content = { text: "serendipity", note: "nice word", title: "Title", authors: "Author", location: 42 };

const answer = {
  model: "jev-1.14.0",
  answers: {
    kind: {
      type: "choice",
      choice: "word",
      confidence: 0.9,
      probabilities: { word: 0.94, phrase: 0.04, sentence: 0.01, skip: 0.01 },
    },
  },
  usage: { input_tokens: 300, output_tokens: 10 },
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A fetch that answers with the given responses in turn and records each request. */
const fakeFetch = (...responses: Response[]) => {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
};

const judge = (options: JevOptions) => jevJudge("key", options).judge(content);

// Lets the fetch promises a step started settle, in real time, before the test looks.
const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10)));

describe("jevJudge", () => {
  test("asks one Choice over the four kinds and returns the judgment", async () => {
    const { fetch, requests } = fakeFetch(json(200, answer));

    const result = await run(judge({ fetch }));

    expect(result).toEqual(
      Result.succeed({
        kind: "word",
        confidence: 0.9,
        probabilities: { word: 0.94, phrase: 0.04, sentence: 0.01, skip: 0.01 },
        model: "jev-1.14.0",
      }),
    );
    expect(requests[0]!.url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(requests[0]!.init.headers).toMatchObject({ Authorization: "Bearer key" });
    const body = JSON.parse(requests[0]!.init.body as string);
    expect(body.model).toBe("jev-latest");
    expect(body.state).toEqual({ highlight: "serendipity", note: "nice word", source: { title: "Title", authors: "Author" } });
    expect(body.questions.kind.type).toBe("choice");
    expect(Object.keys(body.questions.kind.criteria)).toEqual(["word", "phrase", "sentence", "skip"]);
  });

  test("retries a rate-limited or overloaded request, then succeeds", async () => {
    const { fetch, requests } = fakeFetch(json(429, {}, { "retry-after": "2" }), json(529, {}), json(200, answer));

    // On a test clock: Retry-After asks for 2s, then the backoff's second step is 2s.
    const counts = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(judge({ fetch }));
        const seen: number[] = [];
        for (const step of ["0 millis", "1999 millis", "1 millis", "1999 millis", "1 millis"] as const) {
          yield* TestClock.adjust(step);
          yield* settle;
          seen.push(requests.length);
        }
        const judgment = yield* Fiber.join(fiber);
        expect(judgment.kind).toBe("word");
        return seen;
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(counts).toEqual([1, 1, 2, 2, 3]);
  });

  test("gives up after the retries run out", async () => {
    const { fetch } = fakeFetch(json(529, {}), json(529, {}));

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.result(judge({ fetch, retries: 1 })));
        yield* settle;
        yield* TestClock.adjust("1 second");
        yield* settle;
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(result).toEqual(failedWith("HTTP 529"));
  });

  test("names the API key on a 401", async () => {
    const { fetch } = fakeFetch(json(401, { detail: "bad key" }));

    expect(await run(judge({ fetch }))).toEqual(failedWith("TYPESAFE_API_KEY"));
  });

  test("errs on an answer outside the four kinds or missing a probability", async () => {
    const otherKind = { ...answer, answers: { kind: { ...answer.answers.kind, choice: "paragraph" } } };
    const missingProbability = {
      ...answer,
      answers: { kind: { ...answer.answers.kind, probabilities: { word: 1 } } },
    };
    const { fetch } = fakeFetch(json(200, otherKind), json(200, missingProbability));

    expect(await run(judge({ fetch }))).toEqual(failedWith("unexpected response"));
    expect(await run(judge({ fetch }))).toEqual(failedWith("unexpected response"));
  });

  test("errs when the request itself fails", async () => {
    const fetch = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof globalThis.fetch;

    expect(await run(judge({ fetch }))).toEqual(failedWith("ECONNREFUSED"));
  });
});
