import { describe, expect, test } from "bun:test";
import { Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";
import { freeDictionary } from "../../src/infrastructure/free-dictionary/free-dictionary";
import { failedWith, run } from "../effect";
import { fakeFetch, json, settle } from "../http";

// Shaped like the API's answer: one entry per etymology, meanings per part of speech.
const bank = [
  {
    word: "bank",
    phonetics: [{ text: "/bæŋk/" }],
    meanings: [
      {
        partOfSpeech: "noun",
        definitions: [
          { definition: "An institution where one can place and borrow money.", example: "I went to the bank.", synonyms: [] },
          { definition: "The edge of a river.", synonyms: [], antonyms: [] },
        ],
      },
      {
        partOfSpeech: "verb",
        definitions: [{ definition: "To deposit in a bank.", example: "I bank with them." }],
      },
    ],
    sourceUrls: ["https://en.wiktionary.org/wiki/bank"],
  },
  {
    word: "bank",
    meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "A row of similar objects." }, { definition: "" }] }],
    sourceUrls: ["https://en.wiktionary.org/wiki/bank"],
  },
];

describe("freeDictionary", () => {
  test("merges every entry's definitions into senses, in the API's order", async () => {
    const { fetch, requests } = fakeFetch(json(200, bank));

    const result = await run(freeDictionary({ fetch }).lookup("bank"));

    expect(result).toEqual(
      Result.succeed({
        word: "bank",
        senses: [
          {
            partOfSpeech: "noun",
            definition: "An institution where one can place and borrow money.",
            examples: ["I went to the bank."],
          },
          { partOfSpeech: "noun", definition: "The edge of a river.", examples: [] },
          { partOfSpeech: "verb", definition: "To deposit in a bank.", examples: ["I bank with them."] },
          { partOfSpeech: "noun", definition: "A row of similar objects.", examples: [] },
        ],
        sourceUrls: ["https://en.wiktionary.org/wiki/bank"],
      }),
    );
    expect(requests[0]!.url).toBe("https://api.dictionaryapi.dev/api/v2/entries/en/bank");
  });

  test("escapes the word in the URL", async () => {
    const { fetch, requests } = fakeFetch(json(200, []));

    await run(freeDictionary({ fetch }).lookup("rock 'n' roll"));

    expect(requests[0]!.url).toBe("https://api.dictionaryapi.dev/api/v2/entries/en/rock%20'n'%20roll");
  });

  test("returns null for a word the dictionary does not have", async () => {
    const { fetch } = fakeFetch(json(404, { title: "No Definitions Found" }));

    expect(await run(freeDictionary({ fetch }).lookup("qwzx"))).toEqual(Result.succeed(null));
  });

  test("retries a rate-limited or failing request after a wait, then succeeds", async () => {
    const { fetch, requests } = fakeFetch(json(429, {}, { "retry-after": "3" }), json(503, {}), json(200, bank));

    // On a test clock: Retry-After asks for 3s, then the backoff's second step is 2s.
    const counts = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(freeDictionary({ fetch }).lookup("bank"));
        const seen: number[] = [];
        for (const step of ["0 millis", "2999 millis", "1 millis", "1999 millis", "1 millis"] as const) {
          yield* TestClock.adjust(step);
          yield* settle;
          seen.push(requests.length);
        }
        const entry = yield* Fiber.join(fiber);
        expect(entry?.senses).toHaveLength(4);
        return seen;
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(counts).toEqual([1, 1, 2, 2, 3]);
  });

  test("gives up after the retries run out", async () => {
    const { fetch } = fakeFetch(json(500, {}), json(500, {}));

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.result(freeDictionary({ fetch, retries: 1 }).lookup("bank")));
        yield* settle;
        yield* TestClock.adjust("1 second");
        yield* settle;
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(result).toEqual(failedWith("HTTP 500"));
  });

  test("errs without retrying on another HTTP error", async () => {
    const { fetch, requests } = fakeFetch(json(400, {}));

    expect(await run(freeDictionary({ fetch }).lookup("bank"))).toEqual(failedWith("HTTP 400"));
    expect(requests).toHaveLength(1);
  });

  test("errs on a body that is not a list of entries", async () => {
    const { fetch } = fakeFetch(json(200, { title: "something else" }));

    expect(await run(freeDictionary({ fetch }).lookup("bank"))).toEqual(failedWith("unexpected response"));
  });
});
