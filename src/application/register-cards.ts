import { Effect, pipe } from "effect";
import {
  DECKS,
  desiredNote,
  NOTE_TYPE_SPECS,
  NOTE_TYPES,
  planNotes,
  renderedKey,
  SUSPEND_REASONS,
  type NoteAction,
  type SuspendReason,
} from "../domain/anki-note";
import type { SourceName } from "../domain/archive";
import type { Failure } from "../shared/failure";
import { Anki, CardStore } from "./ports";

export type RegisterSummary = Readonly<{
  /** Candidates whose notes were brought in line in this run. */
  registered: number;
  created: number;
  updated: number;
  suspended: Readonly<Record<SuspendReason, number>>;
  /** Notes a person had deleted in Anki; recorded so they are not made again. */
  missingInAnki: number;
  /** Candidates an earlier stage has not caught up with, so nothing is decided for them yet. */
  notReady: number;
  /** Candidates still needing their notes brought in line after this run. */
  waiting: number;
}>;

type Outcome =
  | Readonly<{ type: "created" | "updated" | "missing" }>
  | Readonly<{ type: "suspended"; reason: SuspendReason }>;

/**
 * Makes the note types and decks if missing, then brings the notes of up to `limit` candidates of
 * one source in line with what each should have, oldest first, recording each note as soon as
 * Anki has it. Stops at the first failure; what was recorded before it is kept.
 */
export const registerCards = (
  source: SourceName,
  limit: number,
  now: string,
): Effect.Effect<RegisterSummary, Failure<string>, Anki | CardStore> =>
  Effect.gen(function* () {
    const anki = yield* Anki;
    const cards = yield* CardStore;

    yield* anki.prepare(
      NOTE_TYPES.map((type) => NOTE_TYPE_SPECS[type]),
      NOTE_TYPES.map((type) => DECKS[type]),
    );
    const materials = yield* cards.loadMaterials(source);
    const backlog = materials
      .map((material) => ({ material, actions: planNotes(material) }))
      .filter(({ actions }) => actions.length > 0)
      .toSorted((
        a,
        b,
      ) => a.material.version.localeCompare(b.material.version) || a.material.externalId.localeCompare(b.material.externalId));
    const outcomes = yield* Effect.forEach(backlog.slice(0, limit), ({ material, actions }, registeredBefore) =>
      pipe(
        Effect.forEach(actions, (action) => apply(source, material.externalId, action, now)),
        Effect.mapError((failure) => ({
          ...failure,
          message: `${failure.message} (candidate ${material.externalId}; ${registeredBefore} registered before it)`,
        })),
      ),
    );

    const all = outcomes.flat();
    const count = (type: Outcome["type"]) => all.filter((outcome) => outcome.type === type).length;
    return {
      registered: outcomes.length,
      created: count("created"),
      updated: count("updated"),
      suspended: Object.fromEntries(
        SUSPEND_REASONS.map((reason) => [
          reason,
          all.filter((outcome) => outcome.type === "suspended" && outcome.reason === reason).length,
        ]),
      ) as Record<SuspendReason, number>,
      missingInAnki: count("missing"),
      notReady: materials.filter((material) => desiredNote(material).status === "waiting").length,
      waiting: backlog.length - outcomes.length,
    };
  });

// Each change is recorded right after Anki makes it. If recording a new note fails, Anki keeps the
// note but the store does not know it, and the next run makes it again.
const apply = (
  source: SourceName,
  externalId: string,
  action: NoteAction,
  now: string,
): Effect.Effect<Outcome, Failure<string>, Anki | CardStore> =>
  Effect.gen(function* () {
    const anki = yield* Anki;
    const cards = yield* CardStore;

    switch (action.type) {
      case "create": {
        const { note } = action;
        const noteId = yield* anki.create(note);
        yield* cards.saveNote(source, externalId, { noteId, type: note.type, rendered: renderedKey(note), state: { status: "active" } }, now);
        return { type: "created" };
      }
      case "update": {
        const { registered, note } = action;
        const result = yield* anki.update(registered.noteId, note);
        if (result === "missing") {
          yield* cards.saveNote(source, externalId, { ...registered, state: { status: "deletedInAnki" } }, now);
          return { type: "missing" };
        }
        yield* cards.saveNote(source, externalId, { ...registered, rendered: renderedKey(note), state: { status: "active" } }, now);
        return { type: "updated" };
      }
      case "suspend": {
        const { registered, reason } = action;
        const result = yield* anki.suspend(registered.noteId, reason);
        if (result === "missing") {
          yield* cards.saveNote(source, externalId, { ...registered, state: { status: "deletedInAnki" } }, now);
          return { type: "missing" };
        }
        yield* cards.saveNote(source, externalId, { ...registered, state: { status: "suspended", reason } }, now);
        return { type: "suspended", reason };
      }
    }
  });
