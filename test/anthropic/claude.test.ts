import { describe, expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages";
import { Result } from "effect";
import type { Sense } from "../../src/domain/word-lookup";
import type { CreateMessage } from "../../src/infrastructure/anthropic/claude";
import { claudeExamples } from "../../src/infrastructure/anthropic/claude-examples";
import { claudeExplainer } from "../../src/infrastructure/anthropic/claude-explainer";
import { claudeTranslator } from "../../src/infrastructure/anthropic/claude-translator";
import { failedWith, run } from "../effect";
import { fakeFetch, json } from "../http";

const sense: Sense = { partOfSpeech: "verb", definition: "To stop trying.", examples: [] };

const reply = (text: string, overrides: Partial<BetaMessage> = {}) =>
  ({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text, citations: null }],
    stop_reason: "end_turn",
    stop_details: null,
    stop_sequence: null,
    ...overrides,
  }) as unknown as BetaMessage;

/** A Messages API stand-in that answers with the given replies in turn and records each request. */
const fakeClaude = (...replies: BetaMessage[]) => {
  const requests: MessageCreateParamsNonStreaming[] = [];
  const create: CreateMessage = async (params) => {
    requests.push(params);
    const next = replies.shift();
    if (!next) throw new Error("no more replies");
    return next;
  };
  return { create, requests };
};

describe("claudeExamples", () => {
  test("asks for one sentence using the word in the sense, as structured output at low effort", async () => {
    const { create, requests } = fakeClaude(
      reply(JSON.stringify({ sentence: "Never give up on your dreams." }), { model: "claude-opus-5" }),
    );

    const result = await run(claudeExamples(create).find("give up", sense));

    expect(result).toEqual(
      Result.succeed({ origin: "generated", text: "Never give up on your dreams.", model: "claude-opus-5" }),
    );
    const request = requests[0]!;
    expect(request).toMatchObject({
      model: "claude-opus-5-5",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: { type: "object", required: ["sentence"], additionalProperties: false },
        },
      },
    });
    expect(request.messages[0]!.content).toContain('"give up"');
    expect(request.messages[0]!.content).toContain("(verb) To stop trying.");
  });

  test("errs when the sentence does not use the word as written", async () => {
    const { create } = fakeClaude(reply(JSON.stringify({ sentence: "She gave up." })));

    expect(await run(claudeExamples(create).find("give up", sense))).toEqual(failedWith("does not use it as written"));
  });
});

describe("claudeTranslator", () => {
  test("returns the Japanese translation and gloss with the model that wrote them", async () => {
    const { create, requests } = fakeClaude(
      reply(JSON.stringify({ sentence_ja: " 夢を決してあきらめないで。 ", gloss_ja: "あきらめる" })),
    );

    const result = await run(
      claudeTranslator(create).translate({ word: "give up", sense, sentence: "Never give up on your dreams." }),
    );

    expect(result).toEqual(
      Result.succeed({ sentence: "夢を決してあきらめないで。", gloss: "あきらめる", model: "claude-opus-5-5" }),
    );
    expect(requests[0]!.messages[0]!.content).toContain("Never give up on your dreams.");
  });

  test("errs on an answer missing a field or not JSON", async () => {
    const { create } = fakeClaude(reply(JSON.stringify({ sentence_ja: "文" })), reply("not json"));
    const translate = () => run(claudeTranslator(create).translate({ word: "w", sense, sentence: "A w." }));

    expect(await translate()).toEqual(failedWith("unexpected answer"));
    expect(await translate()).toEqual(failedWith("unexpected answer"));
  });

  test("errs on a refusal, naming its category", async () => {
    const { create } = fakeClaude(
      reply("", {
        content: [],
        stop_reason: "refusal",
        stop_details: { type: "refusal", category: "cyber", explanation: null },
      } as unknown as Partial<BetaMessage>),
    );

    expect(await run(claudeTranslator(create).translate({ word: "w", sense, sentence: "A w." }))).toEqual(
      failedWith("refused (cyber)"),
    );
  });

  test("errs when the answer was cut off at max_tokens", async () => {
    const { create } = fakeClaude(reply('{"sentence_ja": "', { stop_reason: "max_tokens" }));

    expect(await run(claudeTranslator(create).translate({ word: "w", sense, sentence: "A w." }))).toEqual(
      failedWith("ran out of tokens"),
    );
  });

  test("names the API key when the SDK is refused with 401", async () => {
    const { fetch } = fakeFetch(json(401, { type: "error", error: { type: "authentication_error", message: "bad key" } }));
    const client = new Anthropic({ apiKey: "key", fetch, maxRetries: 0 });

    const result = await run(
      claudeTranslator((params) => client.beta.messages.create(params)).translate({ word: "w", sense, sentence: "A w." }),
    );

    expect(result).toEqual(failedWith("ANTHROPIC_API_KEY"));
  });
});

describe("claudeExplainer", () => {
  const content = {
    text: "Had I known, I would have come.",
    note: "inversion?",
    title: "A Book",
    authors: "An Author",
    location: 12,
  };

  test("returns the Japanese translation and grammar with the model that wrote them", async () => {
    const { create, requests } = fakeClaude(
      reply(JSON.stringify({ translation_ja: "知っていたら来たのに。", grammar_ja: "Had I known: if の省略による倒置" })),
    );

    const result = await run(claudeExplainer(create).explain(content));

    expect(result).toEqual(
      Result.succeed({
        translation: "知っていたら来たのに。",
        grammar: "Had I known: if の省略による倒置",
        model: "claude-opus-5-5",
      }),
    );
    const prompt = requests[0]!.messages[0]!.content as string;
    expect(prompt).toContain("Had I known, I would have come.");
    expect(prompt).toContain("Their note on it: inversion?");
    expect(prompt).toContain('"A Book" by An Author');
  });

  test("leaves the note out when the highlight has none", async () => {
    const { create, requests } = fakeClaude(reply(JSON.stringify({ translation_ja: "訳", grammar_ja: "文法" })));

    await run(claudeExplainer(create).explain({ ...content, note: null }));

    expect(requests[0]!.messages[0]!.content).not.toContain("Their note");
  });

  test("errs on an answer missing the grammar", async () => {
    const { create } = fakeClaude(reply(JSON.stringify({ translation_ja: "訳" })));

    expect(await run(claudeExplainer(create).explain(content))).toEqual(failedWith("unexpected answer"));
  });
});
