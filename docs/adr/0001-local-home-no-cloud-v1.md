# Run highlight2anki entirely on the local Linux machine for v1, no cloud

The original design sketch assumed a Mac (Keychain for credentials, launchd for
scheduling) and floated moving the archive to the cloud as a future step. We
decided to run highlight2anki entirely on the local Gentoo Linux machine for v1:
Keychain/launchd become a git-ignored `.env` file/cron, and the archive (SQLite) and
Anki desktop + AnkiConnect all live on this one machine.

We considered hosting the archive (or the Readwise sync job) on EC2 for
always-on scheduling, but AnkiConnect only talks to a running Anki desktop GUI
process, so card registration would still need to happen on a machine with a
display. Splitting sync (cloud) from card registration (local) was possible
but adds real complexity for a feature (never missing a sync window) that
isn't yet a proven need. We chose to ship one simple local pipeline first and
revisit cloud hosting later if it's actually needed, rather than design for it
upfront.

**Update**: the archive itself uses Turso in embedded-replica mode (a local
SQLite file kept in sync with a Turso-hosted primary in the background).
Reads and writes still happen against the local file, so this doesn't move
processing off this machine; it only adds automatic backup and an easy path
to multi-machine access later, without reopening this decision.

**Update**: credentials (Turso token, Amazon session cookie) live in a
git-ignored `.env` rather than `pass`. highlight2anki runs inside a container (see
ADR 0003), and `env_file` hands `.env` to it directly, whereas reaching the
host's `pass`/GPG agent from the container would need extra plumbing for no
real gain on a single-user machine.
