import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages";
import { Config, Context, Effect, Layer, Redacted, Result } from "effect";
import { errorMessage, failure, type Failure } from "../../shared/failure";

// Claude through the Messages API, for the generated content a model has to write.

const MODEL = "claude-opus-5-5";

/** Sends one request to the Messages API. Tests swap in a fake; the SDK retries 429 and 5xx itself. */
export type CreateMessage = (params: Readonly<MessageCreateParamsNonStreaming>) => Promise<BetaMessage>;
export const ClaudeMessages = Context.Service<CreateMessage>("highlight2anki/ClaudeMessages");

/** Claude with the API key in ANTHROPIC_API_KEY. */
export const claudeMessagesLayer = Layer.effect(
  ClaudeMessages,
  Effect.map(Config.Redacted("ANTHROPIC_API_KEY"), (apiKey) => {
    const client = new Anthropic({ apiKey: Redacted.value(apiKey) });
    return (params: Readonly<MessageCreateParamsNonStreaming>) => client.beta.messages.create(params);
  }),
);

export type ClaudeError = Failure<"ClaudeError">;
export const claudeError = failure("ClaudeError");

export type StringsRequest<Key extends string> = Readonly<{
  /** Names the request in failure messages. */
  label: string;
  system: string;
  prompt: string;
  /** The string fields the answer has, all required and non-empty. */
  keys: readonly Key[];
}>;

export type StringsAnswer<Key extends string> = Readonly<{
  fields: Readonly<Record<Key, string>>;
  /** The model that wrote the answer; a fallback model when the first one declined. */
  model: string;
}>;

/** Asks Claude for a JSON object of string fields, as structured output. */
export const askStrings = <Key extends string>(
  create: CreateMessage,
  request: StringsRequest<Key>,
): Effect.Effect<StringsAnswer<Key>, ClaudeError> =>
  Effect.gen(function* () {
    const message = yield* Effect.tryPromise({
      try: () =>
        create({
          model: MODEL,
          max_tokens: 16000,
          // A classifier decline is rerun on the model Anthropic recommends for its category.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "low", format: { type: "json_schema", schema: stringsSchema(request.keys) } },
          system: request.system,
          messages: [{ role: "user", content: request.prompt }],
        }),
      catch: (thrown) =>
        claudeError(
          thrown instanceof Anthropic.AuthenticationError
            ? `Claude: ${request.label}: 401 Unauthorized; check ANTHROPIC_API_KEY`
            : `Claude: ${request.label}: request failed: ${errorMessage(thrown)}`,
        ),
    });
    if (message.stop_reason === "refusal") {
      const category = message.stop_details?.category ?? "no category";
      return yield* Effect.fail(claudeError(`Claude: ${request.label}: refused (${category})`));
    }
    if (message.stop_reason === "max_tokens") {
      return yield* Effect.fail(claudeError(`Claude: ${request.label}: ran out of tokens before finishing`));
    }
    const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    const fields = parseStrings(text, request.keys);
    if (fields === null) {
      return yield* Effect.fail(claudeError(`Claude: ${request.label}: unexpected answer: ${text.slice(0, 500)}`));
    }
    return { fields, model: message.model };
  });

const stringsSchema = (keys: readonly string[]) => ({
  type: "object",
  properties: Object.fromEntries(keys.map((key) => [key, { type: "string" }])),
  required: [...keys],
  additionalProperties: false,
});

const parseStrings = <Key extends string>(
  text: string,
  keys: readonly Key[],
): Readonly<Record<Key, string>> | null => {
  const json = Result.try((): unknown => JSON.parse(text));
  if (Result.isFailure(json) || typeof json.success !== "object" || json.success === null) return null;
  const record = json.success as Readonly<Record<string, unknown>>;
  const values = keys.map((key) => record[key]);
  return values.every((value) => typeof value === "string" && value.trim() !== "")
    ? (Object.fromEntries(keys.map((key) => [key, String(record[key]).trim()])) as Record<Key, string>)
    : null;
};
