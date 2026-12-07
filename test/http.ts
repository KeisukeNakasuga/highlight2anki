import { Effect } from "effect";

/** A JSON response with the given status. */
export const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A fetch that answers with the given responses in turn and records each request. */
export const fakeFetch = (...responses: Response[]) => {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch = (async (
    url: string,
    init: RequestInit,
  ) => {
    requests.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
};

/** Lets the fetch promises a step started settle, in real time, before a test on a TestClock looks. */
export const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10)));
