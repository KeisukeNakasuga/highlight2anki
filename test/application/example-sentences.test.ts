import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { dictionaryExamples, firstExample } from "../../src/application/example-sentences";
import type { ExampleSentences } from "../../src/application/ports";
import type { Example, Sense } from "../../src/domain/word-lookup";
import { failedWith, run, testFailure } from "../effect";

const sense = (...examples: string[]): Sense => ({ partOfSpeech: "verb", definition: "to stop trying", examples });

/** A source that answers `example` and records each word it was asked about. */
const source = (example: Example | null) => {
  const asked: string[] = [];
  const sentences: ExampleSentences = {
    find: (word) => Effect.sync(() => {
      asked.push(word);
      return example;
    }),
  };
  return { sentences, asked };
};

describe("dictionaryExamples", () => {
  test("takes the sense's first example that uses the word as given", async () => {
    const result = await run(
      dictionaryExamples.find("give up", sense("She gave up.", "Never give up on your dreams.", "Don't give up.")),
    );

    expect(result).toEqual(Result.succeed({ origin: "dictionary", text: "Never give up on your dreams." }));
  });

  test("finds nothing when no example uses the word as given", async () => {
    expect(await run(dictionaryExamples.find("give up", sense("She gave up.")))).toEqual(Result.succeed(null));
    expect(await run(dictionaryExamples.find("give up", sense()))).toEqual(Result.succeed(null));
  });
});

describe("firstExample", () => {
  test("takes the first source's sentence without asking the later ones", async () => {
    const first = source({ origin: "dictionary", text: "from the dictionary" });
    const second = source({ origin: "generated", text: "generated", model: "m" });

    const result = await run(firstExample(first.sentences, second.sentences).find("w", sense()));

    expect(result).toEqual(Result.succeed({ origin: "dictionary", text: "from the dictionary" }));
    expect(second.asked).toEqual([]);
  });

  test("falls through to the next source when one has nothing", async () => {
    const first = source(null);
    const second = source({ origin: "generated", text: "generated", model: "m" });

    const result = await run(firstExample(first.sentences, second.sentences).find("w", sense()));

    expect(result).toEqual(Result.succeed({ origin: "generated", text: "generated", model: "m" }));
    expect([first.asked, second.asked]).toEqual([["w"], ["w"]]);
  });

  test("finds nothing when no source has a sentence", async () => {
    expect(await run(firstExample(source(null).sentences).find("w", sense()))).toEqual(Result.succeed(null));
    expect(await run(firstExample().find("w", sense()))).toEqual(Result.succeed(null));
  });

  test("passes a source's failure on", async () => {
    const failing: ExampleSentences = { find: () => Effect.fail(testFailure("source down")) };

    expect(await run(firstExample(source(null).sentences, failing).find("w", sense()))).toEqual(failedWith("source down"));
  });
});
