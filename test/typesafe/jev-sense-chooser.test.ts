import { describe, expect, test } from "bun:test";
import { Result } from "effect";
import type { Sense } from "../../src/domain/word-lookup";
import { jevSenseChooser, MAX_SENSES } from "../../src/infrastructure/typesafe/jev-sense-chooser";
import { failedWith, run } from "../effect";
import { fakeFetch, json } from "../http";

const content = { text: "bank", note: "by the river", title: "Title", authors: "Author", location: 42 };
const senses: Sense[] = [
  { partOfSpeech: "noun", definition: "A place that keeps money.", examples: ["I went to the bank."] },
  { partOfSpeech: "noun", definition: "The edge of a river.", examples: [] },
  { partOfSpeech: "verb", definition: "To deposit in a bank.", examples: [] },
];

const answer = (choice: string, probabilities: Record<string, number>) => ({
  model: "jev-1.14.0",
  answers: { sense: { type: "choice", choice, confidence: 0.8, probabilities } },
});

describe("jevSenseChooser", () => {
  test("asks one Choice over the senses and returns the chosen sense's index", async () => {
    const { fetch, requests } = fakeFetch(json(200, answer("s1", { s0: 0.1, s1: 0.85, s2: 0.05 })));

    const result = await run(jevSenseChooser("key", { fetch }).choose("bank", senses, content));

    expect(result).toEqual(Result.succeed({ index: 1, confidence: 0.8, model: "jev-1.14.0" }));
    const body = JSON.parse(requests[0]!.init.body as string);
    expect(body.state).toEqual({ word: "bank", note: "by the river", source: { title: "Title", authors: "Author" } });
    expect(body.questions.sense.type).toBe("choice");
    expect(body.questions.sense.criteria).toEqual({
      s0: "(noun) A place that keeps money.",
      s1: "(noun) The edge of a river.",
      s2: "(verb) To deposit in a bank.",
    });
  });

  test("offers at most the first 255 senses", async () => {
    const indexes = [...Array(MAX_SENSES + 5).keys()];
    const many: Sense[] = indexes.map((i) => ({ partOfSpeech: "noun", definition: `meaning ${i}`, examples: [] }));
    const probabilities = Object.fromEntries(indexes.slice(0, MAX_SENSES).map((i) => [`s${i}`, 1 / MAX_SENSES]));
    const { fetch, requests } = fakeFetch(json(200, answer("s254", probabilities)));

    const result = await run(jevSenseChooser("key", { fetch }).choose("set", many, content));

    expect(result).toEqual(Result.succeed(expect.objectContaining({ index: 254 })));
    const criteria = JSON.parse(requests[0]!.init.body as string).questions.sense.criteria;
    expect(Object.keys(criteria)).toHaveLength(255);
    expect(criteria.s254).toBe("(noun) meaning 254");
  });

  test("errs on a choice that is not one of the senses", async () => {
    const { fetch } = fakeFetch(json(200, answer("s7", { s0: 0.1, s1: 0.1, s2: 0.1, s7: 0.7 })));

    expect(await run(jevSenseChooser("key", { fetch }).choose("bank", senses, content))).toEqual(
      failedWith("unexpected response"),
    );
  });
});
