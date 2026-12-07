# Look up WORD cards in a dictionary and write their sentences with Claude

A WORD card needs a sentence to blank out, but a Kindle highlight carries no
sentence. The notebook page gives only the highlighted text, and most of what
is highlighted in blue is a single word with no note. So the sentence can't
come from the book. We take it from elsewhere: the word's dictionary entry
first, and a generated sentence when the entry has none.

The card asks for production: its front shows the sentence with the word
blanked out and a Japanese translation of the whole sentence, and the reader
recalls the English word. The back shows the word, the dictionary definition
of the chosen sense, a short Japanese meaning, and the source citation.

The lookup is split into four ports so that each source can be replaced on
its own:

| Port | Job | First implementation |
|---|---|---|
| `Dictionary` | Lists a word's senses with their definitions and examples | Free Dictionary API |
| `SenseChooser` | Picks the sense to use | Jev |
| `ExampleSentences` | Finds one English sentence for the word in that sense | The sense's dictionary example, else Claude |
| `Translator` | Translates the sentence and gives the word's Japanese meaning | Claude |

`ExampleSentences` sources are tried in order and the first sentence wins, so
adding a source (Tatoeba, Merriam-Webster) changes only the composition in
`main`. Each stored lookup records whether its sentence came from the
dictionary or was generated.

We chose the Free Dictionary API (dictionaryapi.dev, built on Wiktionary)
because it needs no key and returns phrasal verbs and idioms ("run out",
"break the ice"). Its senses are finer-grained than a learner's dictionary's,
and many entries have no example; "serendipity" and "ephemeral" had none when
we checked. Merriam-Webster is free for non-commercial use up to 1,000 calls
a day but needs a key and requires its logo in the app. Tatoeba pairs English
sentences with human Japanese translations, but had nothing for the less common
words that get highlighted in books.

Jev chooses the sense, as it makes the type judgment (ADR 0004): the senses are
the options of a Choice, sent with each request. Without the book's sentence,
the only context is the note and the book's title, so confidence will often be
low. A choice below 70% still counts, and the card is marked "needs check".

Claude writes the generated sentences and the translations. ADR 0004 left the
generative model open until a stage needed one. We use Claude Opus 5.5 at low
effort: the translation sits on the front of the card, so its quality is what
the reader studies, and at about 50 cards a day the cost stays around $15 a
month at most. The model is set in one place and can be changed.

A word the dictionary does not list is stored as not found, so it is not looked
up again until its candidate changes. Whether such a word still becomes a card
is decided when cards are built.

The front of the card is now dictionary or generated content rather than the
primary source. ADR 0002 relies on each card showing where it came from, so
the back keeps the dictionary definition and the citation of the highlight.
