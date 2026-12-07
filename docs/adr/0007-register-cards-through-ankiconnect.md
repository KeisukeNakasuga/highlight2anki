# Register cards through AnkiConnect, and suspend rather than delete

The last stages turn what the earlier ones made into Anki cards. Two things
had been left open: ADR 0004 left the model for the SENT card's translation
and grammar until that stage was built, and ADR 0006 left whether a word the
dictionary lacks becomes a card until cards were built.

**SENT and PHRASE cards** are explained by Claude, as WORD cards' sentences
are translated (ADR 0006): Opus 5.5 at low effort, one candidate per call,
through a `SentenceExplainer` port. Claude writes a Japanese translation of
the highlight and a few short points on the grammar a learner needs to read
it. A PHRASE gets the same explanation and a SENT-shaped card until it has a
card shape of its own.

**A word the dictionary lacks gets no card.** The lookup command lists such
words so a person sees them. We expect inflected highlights ("gave up") to land
here, but have not measured how often. Having Claude write the meaning and
sentence instead would leave the back without a dictionary definition, which
weakens what ADR 0002 relies on. We will decide again once real numbers are in.

**Cards are registered through AnkiConnect's API v1** (JSON-RPC 2.0 at
`http://127.0.0.1:8765/api/v1`), which its README recommends for new
integrations over the older version 6 actions. An `Anki` port keeps the rest
of the code unaware of it. The note types (`highlight2anki WORD` and
`highlight2anki SENT`) and the decks are defined in code and made when missing.
A note type that already exists is left as it is, so a later change to a
template has to be applied in Anki by hand or by a future migration step.
Words and sentences go to separate decks, by use: `英単語(highlight2anki)` and
`センテンス(highlight2anki)`.

**A note follows its candidate, and is suspended rather than deleted.** When
the candidate changes, its note is updated in place, so its review history is
kept. When the candidate stops making a card, its note's cards are suspended,
and a person can see why both in Anki (a `highlight2anki::suspended::<reason>`
tag) and in the `anki_notes` table. The reasons:

| Reason | When |
|---|---|
| `highlightDeleted` | The highlight is gone from its source |
| `highlightNoLongerQualifies` | The highlight is still there but no longer meant for study (on Kindle, no longer blue) |
| `judgedSkip` | The changed highlight was judged not English to study |
| `notInDictionary` | The changed word is not in the dictionary |
| `kindChanged` | The candidate was judged another kind; a note of the other type replaces it |

A suspended note is restored when its candidate makes a card again. Deleting
was rejected because it throws away the review history and can't be undone by
the highlight coming back.

highlight2anki's own tags all sit under `highlight2anki::`, so tags a person
adds to a note are kept when the note is rewritten. A note a person deletes in
Anki is recorded as deleted there and never made again: deleting it was their
choice. Duplicates are allowed, since two highlights of the same word are two
cards, each following its own highlight.

**One command runs every step in order** (`src/main/run-pipeline.ts`), for cron.
It stops at the first step that fails, and each step works through at most its
own limit per run.
