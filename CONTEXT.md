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
Classifying a CardCandidate as a WORD card candidate (single word, phrasal verb, idiom), a PHRASE, a SENT card candidate (sentence/clause), or SKIP. Made by TypeSafe's Jev, which also returns how confident it is. A judgment below 70% confidence still counts, but the card it leads to is marked "needs check" (see ADR 0002).

**PHRASE**:
English that is neither a full sentence nor a dictionary entry, such as a noun phrase ("an air of quiet desperation"). Kept apart from WORD, which a dictionary lookup could not handle, and from SENT, so a card shape of its own can be added later. Until then it becomes a card shaped like a SENT card.

**SKIP**:
A CardCandidate that is not English to study, such as Japanese highlighted in blue by mistake. Recorded as a judgment so it is not judged again.

**WORD card**:
Anki card for a word, phrasal verb or idiom, asking for production. Front: an English sentence using the word, with the word blanked out, and a Japanese translation of the whole sentence. The sentence is a dictionary example, or generated when the dictionary has none (see ADR 0006). Back: the word, the dictionary definition of the chosen sense, a short Japanese meaning (generated content), and the source citation.

**SENT card**:
Anki card for a sentence, and for now a PHRASE. Front: the highlighted English as-is (primary source). Back: a Japanese translation and a short grammar explanation (generated content, see ADR 0007), the note on the highlight and the citation.

**Suspended**:
What happens to a registered Anki note when its CardCandidate stops making a card (withdrawn, judged SKIP, a word not in the dictionary, or judged another kind). Its cards are suspended rather than deleted, the reason is recorded with it, and it is restored if the candidate makes a card again (see ADR 0007).
