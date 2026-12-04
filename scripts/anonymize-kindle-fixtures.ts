// Turns real Kindle notebook pages into fixtures that are safe to publish.
//
// Usage: bun scripts/anonymize-kindle-fixtures.ts
//   Reads   test/fixtures/kindle/private/*.html   (git-ignored, saved from read.amazon.co.jp/notebook)
//   Writes  test/fixtures/kindle/<name>.html     (committed)
//
// Only the elements the parser reads are kept; scripts, styles and Amazon's page chrome are dropped.
// Book titles, authors, dates, highlight text, notes, ASINs, the account ID inside annotation IDs
// and session tokens are replaced with made-up values. The script refuses to write a file if any
// original value is still present in it.

import { load, type Cheerio } from "cheerio";
import type { AnyNode } from "domhandler";
import { readdir } from "node:fs/promises";

type Selection = Cheerio<AnyNode>;

const PRIVATE_DIR = "test/fixtures/kindle/private";
const OUT_DIR = "test/fixtures/kindle";
const FAKE_ACCOUNT = "ACCOUNT000000";
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

// Top-level elements to keep. Anything nested inside one of these is kept with it.
const KEEP = [
  "#kp-notebook-library",
  ".kp-notebook-library-each-book",
  ".kp-notebook-library-next-page-start",
  "#kp-notebook-annotations-asin",
  ".kp-notebook-content-limit-state",
  ".kp-notebook-annotations-next-page-start",
  "#kp-notebook-annotations",
  // Continuation responses (?asin=&token=) have no container: the rows sit at the top level.
  "body > div.a-row[id]:not(.kp-notebook-library-each-book)",
  "body > #empty-annotations-pane",
].join(", ");

const ANNOTATION_ROWS = "#kp-notebook-annotations > div, body > div.a-row[id]:not(.kp-notebook-library-each-book)";

const TOKEN_INPUTS: Record<string, string> = {
  ".kp-notebook-library-next-page-start": "FAKE_NEXT_PAGE_TOKEN",
  ".kp-notebook-annotations-next-page-start": "FAKE_NEXT_PAGE_TOKEN",
  ".kp-notebook-content-limit-state": "FAKE_CONTENT_LIMIT_STATE",
};

// Shared across files so the same real ASIN gets the same fake ASIN everywhere.
const asins = new Map<string, string>();
const fakeAsin = (real: string) => {
  if (!asins.has(real)) asins.set(real, `B0FAKE${String(asins.size + 1).padStart(4, "0")}`);
  return asins.get(real)!;
};

function anonymize(html: string): { html: string; originals: Set<string> } {
  const $ = load(html);
  const originals = new Set<string>();
  const remember = (value: string | undefined) => {
    const v = value?.trim();
    if (v && v.length >= 3) originals.add(v);
  };
  const replacements = new Map<string, string>();

  const kept = $(KEEP).filter((
    _,
    el,
  ) => $(el).parents(KEEP).length === 0);
  kept.find("script, style, noscript, iframe, link, meta").remove();
  kept.find("[src], [href], [srcset]").removeAttr("src").removeAttr("href").removeAttr("srcset");

  for (const [selector, fake] of Object.entries(TOKEN_INPUTS)) {
    select(kept, selector).each((_, el) => {
      const value = $(el).attr("value");
      if (value) {
        remember(value);
        $(el).attr("value", fake);
      }
    });
  }

  select(kept, ".kp-notebook-library-each-book").each((i, el) => {
    const book = $(el);
    const asin = book.attr("id")!;
    remember(asin);
    replacements.set(asin, fakeAsin(asin));
    remember(book.find("h2").text());
    book.find("h2").text(`Book title ${i + 1}`);
    remember(book.find("p").text().replace(/^\s*著者:\s*/, ""));
    book.find("p").text(`著者: Author ${i + 1}`);
    const date = book.find(`#kp-notebook-annotated-date-${asin}`);
    remember(date.attr("value"));
    date.attr("value", fakeJapaneseDate(i));
  });

  select(kept, "#kp-notebook-annotations-asin").each((_, el) => {
    const asin = $(el).attr("value")!;
    remember(asin);
    replacements.set(asin, fakeAsin(asin));
  });

  select(kept, ANNOTATION_ROWS).each((i, el) => {
    const row = $(el);
    const id = row.attr("id")!;
    if (id === "empty-annotations-pane") return;
    const parts = Buffer.from(id, "base64").toString("utf8").split(":");
    if (parts.length !== 5) throw new Error(`unexpected annotation id format: ${id}`);
    const [account, asin, position, kind] = parts as [string, string, string, string, string];
    remember(id);
    remember(account);
    remember(parts[4]);
    const fakeUuid = `a00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`;
    const fakeId = Buffer.from([FAKE_ACCOUNT, fakeAsin(asin), position, kind, fakeUuid].join(":")).toString(
      "base64",
    );
    replacements.set(id, fakeId);

    const text = row.find("#highlight");
    remember(text.text());
    // Keep the word/sentence distinction the type judgment will care about. Japanese has no spaces,
    // so only a run of Latin letters counts as a word.
    // Amazon leaves the text empty for content it cannot show (e.g. images); keep that as is.
    const isEmpty = text.text().trim() === "";
    const isWord = /^[A-Za-z'’-]+[,.;:!?]?$/.test(text.text().trim());
    if (!isEmpty) text.text(isWord ? `word${i + 1}` : `Highlighted sentence number ${i + 1}.`);
    const note = row.find("#note");
    if (note.text().trim()) {
      remember(note.text());
      note.text(`Note ${i + 1}`);
    }
  });

  let out = kept
    .toArray()
    .map((el) => $.html(el))
    .join("\n")
    .replace(/>\s+</g, ">\n<");
  // Longest first so an annotation ID is replaced before the ASIN it contains could be.
  for (const [real, fake] of [...replacements].sort((
    a,
    b,
  ) => b[0].length - a[0].length)) {
    out = out.replaceAll(real, fake);
  }
  return { html: out, originals };
}

// load() wraps fragments in <html><body>, and the kept roots may themselves match the selector.
function select(kept: Selection, selector: string): Selection {
  return kept.filter(selector).add(kept.find(selector));
}

function fakeJapaneseDate(index: number): string {
  const d = new Date(Date.UTC(2020, 0, 1 + index));
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日${WEEKDAYS[d.getUTCDay()]}曜日`;
}

// Continuations last, so adding one does not renumber the fake ASINs of the other fixtures.
const isContinuation = (name: string) => name.includes("-continuation");
const names = (await readdir(PRIVATE_DIR))
  .filter((n) => n.endsWith(".html"))
  .sort((
    a,
    b,
  ) => Number(isContinuation(a)) - Number(isContinuation(b)) || a.localeCompare(b));
if (names.length === 0) {
  console.error(`no .html files in ${PRIVATE_DIR}`);
  process.exit(1);
}

for (const name of names) {
  const { html, originals } = anonymize(await Bun.file(`${PRIVATE_DIR}/${name}`).text());
  // The private file name carries a real ASIN, so only the output name goes into the header.
  const outName = name.replace(/-[A-Z0-9]{10}\.html$/, ".html");
  const output = `<!-- Generated by scripts/anonymize-kindle-fixtures.ts from a real ${outName}. Do not edit by hand. -->\n${html}\n`;
  const leaked = [...originals].filter((v) => output.includes(v));
  if (leaked.length > 0) {
    console.error(`${name}: refusing to write, ${leaked.length} original value(s) still present`);
    process.exit(1);
  }
  await Bun.write(`${OUT_DIR}/${outName}`, output);
  console.log(`${PRIVATE_DIR}/${name} -> ${OUT_DIR}/${outName} (${originals.size} values replaced)`);
}
