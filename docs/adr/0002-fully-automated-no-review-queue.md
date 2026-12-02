# Fully automate card creation; skip a review queue by keeping primary source on every card

`/highlight2anki` runs fully automatically end to end (sync, type judgment, dictionary
lookup, card creation, Anki registration) with no per-item interactive
confirmation. A per-item review step was considered to catch generation
errors (mistranslation on SENT cards, wrong sense picked during dictionary
lookup for polysemous words on WORD cards), but it would reintroduce the
manual effort automation is meant to remove.

Instead, every generated card carries the primary source text (the original
highlight/context pulled from the data source) alongside the generated
content (translation, grammar explanation, chosen dictionary sense). If the
generated content doesn't match the primary source, that's visible right on
the card during normal study, so mistakes surface without a separate review
pass.

We also considered adding an automated reviewer agent (a separate agent
invocation, given no shared context with the one that generated the card) to
catch generation errors before registration. We're deferring that for v1 as
unnecessary complexity, but decided now how it would behave if added later:
a flagged card still gets registered and studied normally, just tagged
"needs check" (e.g. in Anki), rather than held back in a pending-review state
that would effectively be a manual queue.
