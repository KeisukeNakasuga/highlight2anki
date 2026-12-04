# highlight2anki

Personal pipeline that turns English reading highlights (Kindle, later Readwise) into Anki flashcards, fully automated end to end: sync, classify, look up meaning, build the card, register it in Anki. No per-item human review; cards instead carry their primary source alongside generated content so mistakes are visible during normal study.

Kindle highlights are also used for Japanese books, so the highlight color marks what is meant for study: only blue highlights become CardCandidates. Highlights of every color are still kept in the archive.

## Language

**CardCandidate**:
One highlight plus its context/notes as it's carried through the highlight2anki pipeline, from raw highlight to a registered Anki card. A CardCandidate follows its highlight: when the highlight changes, the candidate is updated, and when it stops qualifying (no longer blue, or deleted from the source) the candidate is withdrawn. Both carry through to the card.
_Avoid_: highlight (a highlight is the raw item from the source; a CardCandidate is what it becomes once highlight2anki works on it)

**Withdrawn**:
A CardCandidate whose highlight no longer qualifies. Recorded with a time, never removed, and undone if the highlight qualifies again.

**Archive**:
The SQLite store holding a full copy of every item from Kindle and Readwise (plus their source text/files), independent of whether it has become a CardCandidate yet.
_Avoid_: DB, database

**Adapter**:
The swappable entry point that turns a raw highlight from one source (Kindle, Readwise, future custom reader) into a CardCandidate.
_Avoid_: importer, connector

**Primary source**:
The original highlighted text and its context, exactly as captured from the source. Never generated or altered by highlight2anki.
_Avoid_: original text (primary source makes the contrast with generated content explicit)

**Generated content**:
Content highlight2anki produces about a CardCandidate: the dictionary step's chosen meaning/usage, translations, grammar explanations. Contrasted with primary source.
_Avoid_: result, output

**Type judgment**:
Classifying a CardCandidate as a WORD card candidate (single word, phrasal verb, idiom) or SENT card candidate (sentence/clause).

**WORD card**:
Anki card for a word or phrase. Front: a fill-in-the-blank quote from the primary source (a dictionary example sentence if there's no context). Back: the word, its dictionary meaning, and the source citation.

**SENT card**:
Anki card for a sentence. Front: the English sentence as-is. Back: translation and grammar explanation (generated content) shown alongside the full original highlight and citation (primary source).
