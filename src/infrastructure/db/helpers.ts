import { eq } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { Context, Effect, Predicate } from "effect";
import type { SourceName } from "../../domain/archive";
import { errorMessage, failure, type Failure } from "../../shared/failure";
import * as schema from "./schema";
import { sources } from "./schema";

/** The database connection, as a service the repositories' Layers are built from. */
export type Db = LibSQLDatabase<typeof schema>;
export const Db = Context.Service<Db>("highlight2anki/Db");
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Either the database or an open transaction; both run queries the same way. */
export type Conn = Db | Tx;

export type DbError = Failure<"DbError">;
export const dbError = failure("DbError");
const isDbError = (value: unknown): value is DbError => Predicate.isTagged(value, "DbError");

/** Rows or IDs per statement, well under SQLite's limit on bound parameters. */
export const CHUNK_SIZE = 100;

/** Runs one query, turning anything it throws into a DbError labeled with the caller. */
export const query = <T>(label: string, run: () => PromiseLike<T>): Effect.Effect<T, DbError> =>
  Effect.tryPromise({ try: run, catch: (thrown) => dbError(`${label}: ${errorMessage(thrown)}`) });

/**
 * Runs `body` in one transaction. Drizzle commits when its callback resolves and rolls back when it
 * rejects, so `body` runs to a promise that rejects on any failure: a DbError rolls back as surely
 * as an exception does.
 */
export const transaction = <T>(
  label: string,
  db: Db,
  body: (tx: Tx) => Effect.Effect<T, DbError>,
): Effect.Effect<T, DbError> =>
  Effect.tryPromise({
    try: () => db.transaction((tx) => Effect.runPromise(body(tx))),
    catch: (thrown) => (isDbError(thrown) ? thrown : dbError(`${label}: ${errorMessage(thrown)}`)),
  });

export const findSourceId = (label: string, db: Conn, source: SourceName): Effect.Effect<number, DbError> =>
  Effect.gen(function* () {
    const rows = yield* query(label, () =>
      db.select({ id: sources.id }).from(sources).where(eq(sources.sourceName, source)),
    );
    if (rows[0] === undefined) {
      return yield* Effect.fail(dbError(`${label}: no '${source}' row in sources; run the seed first`));
    }
    return rows[0].id;
  });

export const chunks = <T>(items: readonly T[], size: number = CHUNK_SIZE): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (
    _,
    i,
  ) => items.slice(i * size, (i + 1) * size));
