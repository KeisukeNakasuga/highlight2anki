# Make judgments in code through a port, with TypeSafe's Jev as the judge

ADR 0003 assumed the `/highlight2anki` Claude Code skill would drive the
pipeline: Claude would make the judgments itself and shell out to `docker run`
only for the mechanical steps. For the first judgment, the type judgment (word,
phrase, sentence, or skip), we decided instead that the code drives the pipeline
and calls a model through a port (the `Judge` service), one candidate per call.

The pipeline runs unattended (ADR 0002), so we want what it does to be fixed
in code rather than left to a model reading prose instructions. In code, which
candidates are judged, in what order, how many per run, and what happens on a
failure are the same every time. Each candidate is judged in isolation, so
earlier judgments in a long session can't sway later ones. The answer's shape
is enforced and checked at the boundary, and the whole flow can be tested with
a fake judge. A Claude Code skill would also have used the Claude subscription
instead of a pay-per-use API key. We gave that up for the points above.

For the judge we chose Jev, a "System One" model from TypeSafe AI
(https://docs.typesafe.ai). Jev does not generate text. It answers typed
questions: a Choice returns the chosen option, a probability for every option,
and a confidence, and the answer always matches the schema. That fits a
four-way classification exactly. Jev only charges for input, at $0.042 per
million tokens, so 50 judgments a day cost well under a cent. The confidence
also gives ADR 0002's deferred "needs check" tag a source without another model
call: a judgment below 70% confidence still counts, but its card is marked
"needs check". We store the confidence, every option's probability, and the model
version with each judgment, so the threshold can be revisited against real
data, and judgments can be redone when the instructions or the model change.

We also considered calling the Claude API from code for the judgment. It would
work, but it costs more per call, its confidence is not calibrated the way
Jev's is, and its JSON output needs parsing and validation.

Known risks: Jev was in early access when we adopted it (released 2026-09-15),
its service is hosted on the US West Coast, and its docs note that it can lean
toward options listed first. The port keeps the judge replaceable, so a
switch to another model or to the Claude API changes only the infrastructure.
We call Jev's HTTP API with `fetch` instead of its JavaScript SDK, which the
docs list as needing Node 22 and which we have not verified under Bun.

Jev can't write text, so the SENT card's translation and grammar explanation
will still need a generative model. That choice is made when that stage is
built.
