import { describe, expect, test } from "bun:test";
import { Effect, Result } from "effect";
import { fetchNotebook, type NotebookGet } from "../../src/infrastructure/kindle/fetch-notebook";
import type { Failure } from "../../src/shared/failure";
import { failedWith, run, testFailure } from "../effect";

// Minimal pages with only the elements the parser reads.
const input = (
  cls: string,
  value = "",
) => `<input type="hidden" class="${cls}" value="${value}"/>`;

const book = (asin: string) => `
  <div id="${asin}" class="a-row kp-notebook-library-each-book">
    <h2>Title ${asin}</h2><p>著者: Author</p>
    <input type="hidden" id="kp-notebook-annotated-date-${asin}" value="2020年1月1日水曜日"/>
  </div>`;

const libraryPage = (asins: string[], next = "") =>
  `<div id="kp-notebook-library">${asins.map(book).join("")}</div>${input("kp-notebook-library-next-page-start", next)}`;

const row = (id: string, location: number) => `
  <div id="${id}" class="a-row a-spacing-base">
    <input type="hidden" id="kp-annotation-location" value="${location}"/>
    <div class="kp-notebook-highlight kp-notebook-highlight-blue"><span id="highlight">text ${id}</span></div>
    <div id="note-"><span id="note"></span></div>
  </div>`;

const annotationsPage = (asin: string, rows: string[], next = "", limitState = "") => `
  <input type="hidden" id="kp-notebook-annotations-asin" value="${asin}"/>
  ${input("kp-notebook-content-limit-state", limitState)}
  ${input("kp-notebook-annotations-next-page-start", next)}
  <div id="kp-notebook-annotations">${rows.join("")}<div id="empty-annotations-pane"></div></div>`;

const continuation = (rows: string[], next = "", limitState = "") =>
  `${input("kp-notebook-content-limit-state", limitState)}${input("kp-notebook-annotations-next-page-start", next)}${rows.join("")}`;

/** A fake Amazon that serves the given pages and records every path requested. */
const fakeGet = (pages: Record<string, string>) => {
  const requested: string[] = [];
  const get: NotebookGet = (path) =>
    Effect.suspend(() => {
      requested.push(path);
      const page = pages[path];
      return page === undefined ? Effect.fail<Failure<string>>(testFailure(`no page for ${path}`)) : Effect.succeed(page);
    });
  return { get, requested };
};

describe("fetchNotebook", () => {
  test("follows library and highlight pagination, sending back the token and content limit state", async () => {
    const { get, requested } = fakeGet({
      "/notebook": libraryPage(["B1", "B2"], "LIB2"),
      "/notebook?library=list&token=LIB2&": libraryPage(["B2", "B3"]),
      "/notebook?asin=B1&contentLimitState=&": annotationsPage("B1", [row("h1", 10)], "T2", "S1"),
      "/notebook?asin=B1&token=T2&contentLimitState=S1&": continuation([row("h2", 20)], "T3", "S2"),
      "/notebook?asin=B1&token=T3&contentLimitState=S2&": continuation([row("h3", 30)]),
      "/notebook?asin=B2&contentLimitState=&": annotationsPage("B2", [row("h4", 5)]),
      "/notebook?asin=B3&contentLimitState=&": annotationsPage("B3", []),
    });

    const result = await run(fetchNotebook(get));

    expect(Result.isSuccess(result)).toBe(true);
    if (!Result.isSuccess(result)) return;
    expect(result.success.map(({ book, highlights }) => [book.asin, highlights.map((h) => h.id)])).toEqual([
      ["B1", ["h1", "h2", "h3"]],
      ["B2", ["h4"]],
      ["B3", []],
    ]);
    // B2 appears on both library pages but is fetched once.
    expect(requested.filter((p) => p.startsWith("/notebook?asin=B2"))).toHaveLength(1);
  });

  test("stops at the first failed request and returns its error", async () => {
    const { get, requested } = fakeGet({
      "/notebook": libraryPage(["B1", "B2"]),
      "/notebook?asin=B1&contentLimitState=&": annotationsPage("B1", [row("h1", 10)], "T2", "S1"),
    });

    const result = await run(fetchNotebook(get));

    expect(result).toEqual(failedWith("no page for /notebook?asin=B1&token=T2&contentLimitState=S1&"));
    expect(requested.some((p) => p.includes("B2"))).toBe(false);
  });
});
