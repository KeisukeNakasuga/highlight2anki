import type { CandidateContent } from "./card-candidate";
import { NEEDS_CHECK_BELOW, type CandidateKind } from "./judgment";
import type { Explanation } from "./sentence-explanation";
import { headword, lookupNeedsCheck, wordPattern, type WordLookup } from "./word-lookup";

// The card stage: what Anki note each CardCandidate should have, and what to do to the notes it
// already has. A note follows its candidate: it is updated when the candidate's content changes,
// and suspended, never deleted, when the candidate stops making a card. Why it was suspended is
// recorded with it.

/** The two shapes of note: a WORD card, and a SENT card (also used for PHRASEs). */
export const NOTE_TYPES = ["word", "sentence"] as const;
export type NoteType = (typeof NOTE_TYPES)[number];

/** Notes are filed by use: words in one deck, sentences and phrases in another. */
export const DECKS: Readonly<Record<NoteType, string>> = {
  word: "英単語(highlight2anki)",
  sentence: "センテンス(highlight2anki)",
};

/** What one note holds. Field values are HTML. */
export type NoteContent = Readonly<{
  type: NoteType;
  fields: Readonly<Record<string, string>>;
  /** The tags highlight2anki manages; a person's own tags on the note are left alone. */
  tags: readonly string[];
}>;

/**
 * Why a note was suspended:
 * - highlightDeleted: the highlight is gone from its source.
 * - highlightNoLongerQualifies: the highlight is still there but no longer meant for study (on
 *   Kindle, no longer blue).
 * - judgedSkip: the candidate, as it now reads, was judged not English to study.
 * - notInDictionary: the word, as it now reads, is not in the dictionary.
 * - kindChanged: the candidate was judged another kind, so a note of the other type replaced it.
 */
export const SUSPEND_REASONS = [
  "highlightDeleted",
  "highlightNoLongerQualifies",
  "judgedSkip",
  "notInDictionary",
  "kindChanged",
] as const;
export type SuspendReason = (typeof SUSPEND_REASONS)[number];

/** Why a candidate was withdrawn, which decides why its note is suspended. */
export type Withdrawal = "deletedFromSource" | "noLongerQualifies";

/**
 * A note highlight2anki registered. `deletedInAnki` means a person deleted it in Anki; it is not
 * made again, since deleting it there was their choice.
 */
export type RegisteredNote = Readonly<{
  noteId: string;
  type: NoteType;
  /** The note's content when last written, as `renderedKey` gives it; unchanged content is not written again. */
  rendered: string;
  state:
    | Readonly<{ status: "active" }>
    | Readonly<{ status: "suspended"; reason: SuspendReason }>
    | Readonly<{ status: "deletedInAnki" }>;
}>;

/** One candidate with everything the stages before this one made for it, and the notes it has. */
export type CardMaterial = Readonly<{
  externalId: string;
  content: CandidateContent;
  /** Identifies the candidate's current content; changes whenever the candidate does. */
  version: string;
  /** Why the candidate was withdrawn; null while it is not. */
  withdrawal: Withdrawal | null;
  judgment: Readonly<{ kind: CandidateKind; confidence: number; version: string }> | null;
  lookup: Readonly<{ version: string; lookup: WordLookup }> | null;
  explanation: Readonly<{ version: string; explanation: Explanation }> | null;
  notes: readonly RegisteredNote[];
}>;

/**
 * What a candidate should have in Anki: a note with this content, no note (for a reason), or
 * nothing decided yet because an earlier stage has not caught up with the candidate's current version.
 */
export type DesiredNote =
  | Readonly<{ status: "note"; note: NoteContent }>
  | Readonly<{ status: "none"; reason: SuspendReason }>
  | Readonly<{ status: "waiting" }>;

export const desiredNote = (material: CardMaterial): DesiredNote => {
  const { withdrawal, judgment, lookup, explanation, version } = material;
  if (withdrawal !== null) {
    return { status: "none", reason: withdrawal === "deletedFromSource" ? "highlightDeleted" : "highlightNoLongerQualifies" };
  }
  if (judgment === null || judgment.version !== version) return { status: "waiting" };
  switch (judgment.kind) {
    case "skip":
      return { status: "none", reason: "judgedSkip" };
    case "word":
      if (lookup === null || lookup.version !== version) return { status: "waiting" };
      return lookup.lookup.status === "notFound"
        ? { status: "none", reason: "notInDictionary" }
        : { status: "note", note: wordNote(material.content, judgment.confidence, lookup.lookup) };
    case "sentence":
    case "phrase":
      if (explanation === null || explanation.version !== version) return { status: "waiting" };
      return { status: "note", note: sentenceNote(material.content, judgment, explanation.explanation) };
  }
};

export type NoteAction =
  | Readonly<{ type: "create"; note: NoteContent }>
  | Readonly<{ type: "update"; registered: RegisteredNote; note: NoteContent }>
  | Readonly<{ type: "suspend"; registered: RegisteredNote; reason: SuspendReason }>;

/**
 * What to do in Anki to bring a candidate's notes in line with what it should have. A candidate
 * has at most one note of each type: a changed kind suspends the note of the old type and makes
 * one of the new type, and a note of a type already made is updated (and restored if suspended)
 * rather than made again. Notes already suspended stay as they are.
 */
export const planNotes = (material: CardMaterial): readonly NoteAction[] => {
  const desired = desiredNote(material);
  const active = material.notes.filter((registered) => registered.state.status === "active");
  switch (desired.status) {
    case "waiting":
      return [];
    case "none":
      return active.map((registered) => ({ type: "suspend", registered, reason: desired.reason }));
    case "note": {
      const { note } = desired;
      const replaced = active
        .filter((registered) => registered.type !== note.type)
        .map((registered): NoteAction => ({ type: "suspend", registered, reason: "kindChanged" }));
      const same = material.notes.find((registered) => registered.type === note.type);
      return [...replaced, ...ownAction(same, note)];
    }
  }
};

const ownAction = (
  registered: RegisteredNote | undefined,
  note: NoteContent,
): readonly NoteAction[] => {
  if (registered === undefined) return [{ type: "create", note }];
  if (registered.state.status === "deletedInAnki") return [];
  if (registered.state.status === "active" && registered.rendered === renderedKey(note)) return [];
  return [{ type: "update", registered, note }];
};

/** A note's content as one string, to tell whether it changed since it was written. */
export const renderedKey = (note: NoteContent): string => JSON.stringify({ fields: note.fields, tags: note.tags });

// Tags. highlight2anki's own tags sit under one parent, so a person's tags can be told apart.

const TAG = "highlight2anki";
export const NEEDS_CHECK_TAG = `${TAG}::needs-check`;
export const suspendedTag = (reason: SuspendReason): string => `${TAG}::suspended::${reason}`;

const isOwnTag = (tag: string): boolean => tag === TAG || tag.startsWith(`${TAG}::`);

/** A suspended note's tags: as they were, with the tag of why it was suspended in place of any earlier one. */
export const withSuspendedTag = (
  existing: readonly string[],
  reason: SuspendReason,
): readonly string[] => [...existing.filter((tag) => !tag.startsWith(`${TAG}::suspended::`)), suspendedTag(reason)];

/** A note's tags after writing `own`: the person's tags kept, highlight2anki's replaced. */
export const mergeTags = (
  existing: readonly string[],
  own: readonly string[],
): readonly string[] => [...existing.filter((tag) => !isOwnTag(tag)), ...own];

// The WORD card: the example sentence with the word blanked out, and its translation, on the
// front; the word, the dictionary's sense and the primary source on the back.

const wordNote = (
  content: CandidateContent,
  judgmentConfidence: number,
  lookup: Extract<WordLookup, { status: "found" }>,
): NoteContent => {
  const word = headword(content.text);
  const { sense, example, translation } = lookup;
  return {
    type: "word",
    fields: {
      Word: escapeHtml(word),
      Cloze: replaceWord(example.text, word, () => '<span class="blank">[...]</span>'),
      SentenceJa: escapeHtml(translation.sentence),
      Sentence: replaceWord(example.text, word, (used) => `<b>${escapeHtml(used)}</b>`),
      Definition: escapeHtml(`(${sense.partOfSpeech}) ${sense.definition}`),
      Meaning: escapeHtml(translation.gloss),
      Highlight: escapeHtml(content.text),
      ...primarySource(content),
      Provenance: [
        example.origin === "dictionary" ? "例文: 辞書" : `例文: ${escapeHtml(example.model)}が作成`,
        `訳: ${escapeHtml(translation.model)}`,
        ...lookup.dictionarySource.map((url) => `辞書: ${link(url)}`),
      ].join("<br>"),
    },
    tags: [
      TAG,
      `${TAG}::word`,
      ...(judgmentConfidence < NEEDS_CHECK_BELOW || lookupNeedsCheck(lookup) ? [NEEDS_CHECK_TAG] : []),
      ...(example.origin === "generated" ? [`${TAG}::generated-example`] : []),
    ],
  };
};

// The SENT card: the highlight itself on the front; its translation and grammar on the back.

const sentenceNote = (
  content: CandidateContent,
  judgment: Readonly<{ kind: CandidateKind; confidence: number }>,
  explanation: Explanation,
): NoteContent => ({
  type: "sentence",
  fields: {
    Sentence: escapeHtml(content.text),
    Translation: escapeHtml(explanation.translation),
    Grammar: lines(explanation.grammar),
    ...primarySource(content),
    Provenance: `訳と解説: ${escapeHtml(explanation.model)}`,
  },
  tags: [TAG, `${TAG}::${judgment.kind}`, ...(judgment.confidence < NEEDS_CHECK_BELOW ? [NEEDS_CHECK_TAG] : [])],
});

/**
 * The primary source, on the back of every card: the note on the highlight and where it is from. A
 * WORD card also shows the highlight; a SENT card's front already is the highlight.
 */
const primarySource = (content: CandidateContent) => ({
  Note: content.note === null ? "" : lines(content.note),
  Source: escapeHtml(
    `${content.title} — ${content.authors}${content.location === null ? "" : `、位置No. ${content.location}`}`,
  ),
});

/** `text` as HTML, with every whole-word use of `word` replaced by `mark` and the rest escaped. */
const replaceWord = (
  text: string,
  word: string,
  mark: (used: string) => string,
): string => {
  const pattern = wordPattern(word, "giu");
  const uses = [...text.matchAll(pattern)];
  const between = text.split(pattern);
  return between.map((
part, 
i
) => escapeHtml(part) + (uses[i] === undefined ? "" : mark(uses[i][0]))).join("");
};

/** A link to `url` when it is a web address; anything else, such as a javascript: URL, stays plain text. */
const link = (url: string): string =>
  /^https?:\/\//i.test(url) ? `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>` : escapeHtml(url);

const lines = (text: string): string => escapeHtml(text).replaceAll("\n", "<br>");

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

// The note types, as Anki is asked to make them when they are missing.

export type NoteTypeSpec = Readonly<{
  name: string;
  fields: readonly string[];
  front: string;
  back: string;
  css: string;
}>;

const primarySourceHtml = (highlight: string) => `<div class="primary">
${highlight}{{#Note}}<div class="note">{{Note}}</div>{{/Note}}
<div class="source">{{Source}}</div>
</div>
<div class="provenance">{{Provenance}}</div>`;

const CSS = `.card { font-family: -apple-system, "Hiragino Sans", "Noto Sans CJK JP", sans-serif; font-size: 20px; line-height: 1.6; text-align: left; max-width: 40em; margin: 0 auto; padding: 0 1em; }
.blank { color: #2563eb; font-weight: bold; }
.ja, .meaning, .translation { color: #444; }
.word { font-size: 1.4em; font-weight: bold; }
.definition, .grammar { margin-top: 0.5em; }
.primary { margin-top: 1em; padding-top: 0.5em; border-top: 1px solid #ddd; font-size: 0.85em; }
.note { color: #666; }
.source, .provenance { color: #888; font-size: 0.75em; }
.nightMode .ja, .nightMode .meaning, .nightMode .translation { color: #bbb; }`;

export const NOTE_TYPE_SPECS: Readonly<Record<NoteType, NoteTypeSpec>> = {
  word: {
    name: "highlight2anki WORD",
    fields: ["Word", "Cloze", "SentenceJa", "Sentence", "Definition", "Meaning", "Highlight", "Note", "Source", "Provenance"],
    front: `<div class="cloze">{{Cloze}}</div>
<div class="ja">{{SentenceJa}}</div>`,
    back: `{{FrontSide}}
<hr id="answer">
<div class="word">{{Word}}</div>
<div class="sentence">{{Sentence}}</div>
<div class="definition">{{Definition}}</div>
<div class="meaning">{{Meaning}}</div>
${primarySourceHtml('<div class="highlight">{{Highlight}}</div>\n')}`,
    css: CSS,
  },
  sentence: {
    name: "highlight2anki SENT",
    fields: ["Sentence", "Translation", "Grammar", "Note", "Source", "Provenance"],
    front: `<div class="sentence">{{Sentence}}</div>`,
    back: `{{FrontSide}}
<hr id="answer">
<div class="translation">{{Translation}}</div>
<div class="grammar">{{Grammar}}</div>
${primarySourceHtml("")}`,
    css: CSS,
  },
};
