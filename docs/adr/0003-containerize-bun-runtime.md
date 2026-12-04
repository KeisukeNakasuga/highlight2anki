# Run Bun inside Docker instead of installing it on the host

Bun isn't packaged in Gentoo portage, and we didn't want to pull it onto the
host outside of portage's management. We run Bun scripts inside a Docker
container built from the official `oven/bun` image instead (see
`Dockerfile`); the host only needs `docker`.

This only containerizes script execution. Claude Code CLI and cron still run
natively on the host, matching [ADR 0001](./0001-local-home-no-cloud-v1.md);
the `/highlight2anki` skill shells out to `docker run` for each mechanical step
instead of calling `bun` directly. The container needs `--network host` to
reach AnkiConnect, which Anki desktop exposes on the host's `localhost:8765`.

**Update**: judgments are no longer left to the skill. The code drives the
pipeline and calls a model through a port for each judgment; see
[ADR 0004](./0004-judgments-in-code-with-jev.md). Containerizing Bun is
unchanged.
