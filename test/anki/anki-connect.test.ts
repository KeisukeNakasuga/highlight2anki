import { describe, expect, test } from "bun:test";
import { Result } from "effect";
import { NOTE_TYPE_SPECS, type NoteContent } from "../../src/domain/anki-note";
import { ankiConnect, DEFAULT_ENDPOINT } from "../../src/infrastructure/anki/anki-connect";
import { failedWith, run } from "../effect";
import { fakeFetch, json } from "../http";

const ok = (result: unknown) => json(200, { jsonrpc: "2.0", id: 1, result });
const rpcError = (code: number, type: string, message: string) =>
  json(200, { jsonrpc: "2.0", id: 1, error: { code, message, data: { type } } });

const anki = (...responses: Response[]) => {
  const { fetch, requests } = fakeFetch(...responses);
  const calls = () =>
    requests.map(({ url, init }) => {
      const body = JSON.parse(init.body as string) as { jsonrpc: string; id: number; method: string; params: unknown };
      expect(url).toBe(DEFAULT_ENDPOINT);
      expect(body).toMatchObject({ jsonrpc: "2.0", id: 1 });
      return [body.method, body.params];
    });
  return { client: ankiConnect({ endpoint: DEFAULT_ENDPOINT, apiKey: null, fetch }), calls, requests };
};

const note: NoteContent = {
  type: "word",
  fields: { Word: "give up" },
  tags: ["highlight2anki", "highlight2anki::word"],
};

describe("ankiConnect", () => {
  test("prepare makes the missing note types and every deck", async () => {
    const { client, calls } = anki(
      ok([{ id: "1", name: "Basic" }, { id: "2", name: "highlight2anki SENT" }]),
      ok({}),
      ok({ id: "10", name: "英単語(highlight2anki)" }),
      ok({ id: "11", name: "センテンス(highlight2anki)" }),
    );

    const result = await run(
      client.prepare([NOTE_TYPE_SPECS.word, NOTE_TYPE_SPECS.sentence], ["英単語(highlight2anki)", "センテンス(highlight2anki)"]),
    );

    expect(result).toEqual(Result.succeed(undefined));
    expect(calls()).toEqual([
      ["noteTypes.list", {}],
      [
        "noteTypes.create",
        {
          name: "highlight2anki WORD",
          fields: NOTE_TYPE_SPECS.word.fields.map((name) => ({ name })),
          templates: [{ name: "Card 1", questionHtml: NOTE_TYPE_SPECS.word.front, answerHtml: NOTE_TYPE_SPECS.word.back }],
          css: NOTE_TYPE_SPECS.word.css,
        },
      ],
      ["decks.create", { name: "英単語(highlight2anki)" }],
      ["decks.create", { name: "センテンス(highlight2anki)" }],
    ]);
  });

  test("create makes the note in its type's deck, allowing duplicates, and returns its ID", async () => {
    const { client, calls } = anki(ok({ noteId: "1700", cardIds: ["1701"] }));

    expect(await run(client.create(note))).toEqual(Result.succeed("1700"));
    expect(calls()).toEqual([
      [
        "notes.create",
        {
          noteType: { name: "highlight2anki WORD" },
          deck: { name: "英単語(highlight2anki)" },
          fields: { Word: "give up" },
          tags: ["highlight2anki", "highlight2anki::word"],
          duplicates: { allow: true },
        },
      ],
    ]);
  });

  test("update writes the fields, keeps a person's tags, and restores the cards", async () => {
    const { client, calls } = anki(
      ok({ id: "1700", tags: ["mine", "highlight2anki::needs-check", "highlight2anki::suspended::judgedSkip"], cardIds: ["1701"] }),
      ok({}),
      ok({ items: [{ index: 0, result: { changed: true } }] }),
    );

    expect(await run(client.update("1700", note))).toEqual(Result.succeed("updated"));
    expect(calls()).toEqual([
      ["notes.get", { id: "1700" }],
      ["notes.update", { id: "1700", patch: { fields: { Word: "give up" }, tags: ["mine", "highlight2anki", "highlight2anki::word"] } }],
      ["cards.setSuspended", { ids: ["1701"], suspended: false }],
    ]);
  });

  test("suspend tags the note with the reason and suspends its cards", async () => {
    const { client, calls } = anki(
      ok({ id: "1700", tags: ["mine", "highlight2anki::word"], cardIds: ["1701", "1702"] }),
      ok({}),
      ok({ items: [{ index: 0, result: {} }, { index: 1, result: {} }] }),
    );

    expect(await run(client.suspend("1700", "highlightDeleted"))).toEqual(Result.succeed("suspended"));
    expect(calls()).toEqual([
      ["notes.get", { id: "1700" }],
      ["notes.update", { id: "1700", patch: { tags: ["mine", "highlight2anki::word", "highlight2anki::suspended::highlightDeleted"] } }],
      ["cards.setSuspended", { ids: ["1701", "1702"], suspended: true }],
    ]);
  });

  test("update and suspend report a note no longer in Anki as missing", async () => {
    const { client, calls } = anki(
      rpcError(1001, "notFound", "Note not found."),
      rpcError(1001, "notFound", "Note not found."),
    );

    expect(await run(client.update("1700", note))).toEqual(Result.succeed("missing"));
    expect(await run(client.suspend("1700", "judgedSkip"))).toEqual(Result.succeed("missing"));
    expect(calls().map(([method]) => method)).toEqual(["notes.get", "notes.get"]);
  });

  test("errs with AnkiConnect's error, and on a card it could not suspend", async () => {
    const { client } = anki(
      rpcError(1002, "validationFailed", "Field is empty."),
      ok({ id: "1700", tags: [], cardIds: ["1701"] }),
      ok({}),
      ok({ items: [{ index: 0, error: { code: 1003, message: "Editor open." } }] }),
    );

    expect(await run(client.create(note))).toEqual(failedWith("notes.create: Field is empty. (validationFailed)"));
    expect(await run(client.suspend("1700", "judgedSkip"))).toEqual(failedWith("cards.setSuspended"));
  });

  test("names the likely cause when AnkiConnect cannot be reached or refuses the key", async () => {
    const unreachable = ankiConnect({
      endpoint: DEFAULT_ENDPOINT,
      apiKey: null,
      fetch: (() => Promise.reject(new Error("ECONNREFUSED"))) as unknown as typeof fetch,
    });
    const { client, requests } = anki(new Response(null, { status: 401 }));

    expect(await run(unreachable.create(note))).toEqual(failedWith("is Anki running with AnkiConnect?"));
    expect(await run(client.create(note))).toEqual(failedWith("check ANKI_CONNECT_API_KEY"));
    expect(new Headers(requests[0]!.init.headers).get("authorization")).toBeNull();
  });

  test("sends the API key as a Bearer token when one is set", async () => {
    const { fetch, requests } = fakeFetch(ok([]));

    await run(ankiConnect({ endpoint: DEFAULT_ENDPOINT, apiKey: "secret", fetch }).prepare([], []));

    expect(new Headers(requests[0]!.init.headers).get("authorization")).toBe("Bearer secret");
  });
});
