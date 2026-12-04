# Write side effects as Effect values

## Decision

Code in `src` uses [Effect](https://effect.website) (v4) for anything that can
fail or touches the outside world. A function that does I/O returns an
`Effect` instead of a `Promise`, and does not `throw`:

```ts
Effect.Effect<A, E, R>
//            │  │  └ the services it needs (R)
//            │  └─── how it can fail (E)
//            └────── what it returns on success (A)
```

An `Effect` is a description of the work. Nothing runs until a runtime runs
it, and only `src/main` does that, with `BunRuntime.runMain`.

**Errors are values with a tag.** A failure is a readonly
`{ _tag, message }` object (`Failure` in `src/shared/failure.ts`), not a class:

```ts
export type SessionExpired = Failure<"SessionExpired">;
const sessionExpired = failure("SessionExpired");

return yield* Effect.fail(sessionExpired("Kindle notebook: /notebook redirected (HTTP 302); ..."));
```

Pure code that can fail (parsers, the adapter, `archiveSnapshot`) returns
Effect's `Result` instead, and a caller lifts it with `Effect.fromResult`.

**Dependencies are services in `R`.** Each port is a type and a key of the same
name in `src/application/ports.ts`. A use case yields the key to get the
implementation, so what it needs shows up in its type:

```ts
export const SourceItems = Context.Service<SourceItems>("highlight2anki/SourceItems");

export const syncArchive = (source: SourceName, now: string)
  : Effect.Effect<SyncSummary, Failure<string>, SourceItems | ArchiveStore> =>
  Effect.gen(function* () {
    const sourceItems = yield* SourceItems;
    const archive = yield* ArchiveStore;
    // ...
  });
```

The layers keep the dependency rule of clean architecture:

| Layer | Holds | Knows about services |
|---|---|---|
| `src/domain` | Types and pure functions | No |
| `src/application` | The service keys (ports) and the use cases | Defines them |
| `src/infrastructure` | `makeXxx(...)` building each implementation, and a `Layer` providing it | Implements them. The database connection is a service of its own (`Db`), which the repository Layers are built from |
| `src/main` | Picks the Layers and runs the program with `runMain` | Composes them |

There is one service per implementation module: `SourceItems`, `ArchiveStore`,
`CandidateStore`, `JudgmentStore` and `Judge`. A use case's `R` then lists only
what it uses: `buildCandidates` needs `ArchiveStore | CandidateStore`, not the
judgment store that shares the same database. The adapter (`ToCandidateContent`)
is not a service: it has no side effects, and which one to use is the caller's
choice of source.

**How we write it.** `Effect.gen` with one `yield*` per line, never nested
inside another expression. `pipe` for a step or two. No point-free calls such
as `Effect.map(fetchNotebook(get), toArchiveItems)`; we write the lambda, as the
Effect guidelines advise.

```ts
// Not this
const snapshot = yield* Effect.fromResult(archiveSnapshot(source, yield* sourceItems.fetchItems()));

// This
const items = yield* sourceItems.fetchItems();
const snapshot = yield* Effect.fromResult(archiveSnapshot(source, items));
```

ESLint's `functional/no-throw-statements` keeps `throw` out of `src`. Tests and
the dev scripts in `scripts/` are exempt.

## Trade-offs

| Choice | What we get | What we pay |
|---|---|---|
| Effect instead of our own `Result` type | A typed error channel, `pipe`, retries (`Effect.retry` with a `Schedule`), resource cleanup (`Effect.acquireRelease`), configuration (`Config`) and a test clock (`TestClock`), without writing them. | A large dependency (85 MB in `node_modules`). Every contributor has to learn generators, services and Layers. TypeScript does not stop a function that is not an `Effect` from doing I/O, so the style is kept by review and lint, not by the compiler. |
| Effects as descriptions, run only in `src/main` | The same value can be retried, timed out or run against a test clock. I/O happens at one place. | Nothing happens until something runs the effect. Code that hands work to a promise-based library (the drizzle transaction) has to convert back with `Effect.runPromise`. |
| Services in `R` instead of passing functions as arguments | Missing an implementation is a type error at `runMain`. A use case's type says what it touches. Tests swap an implementation with `Effect.provideService`. | More declarations: a type, a key and a Layer per port. `src/main` has to assemble the Layers. |
| Plain `{ _tag, message }` failures instead of `Data.TaggedError` classes | Fits the lint rule against classes. Failures compare with `toEqual` in tests. | No stack trace. `runMain` prints `Error: <message>` from the object's `message`. |
| `Effect.forEach` without `concurrency` | One request at a time, in order. Nothing runs after a failure. Jev's rate limit (HTTP 429) and Amazon are not hammered. The type judgment saves each judgment as it goes, so a failure keeps the earlier ones. | Slower than running in parallel. |

## Facts to keep in mind

**Libraries still throw or reject.** They are turned into failures at the edges:

| Where | How |
|---|---|
| Database (`src/infrastructure/db`) | Every query goes through `query(label, run)` (`helpers.ts`), an `Effect.tryPromise` that turns a rejection into a `DbError` labelled with the repository. |
| Kindle notebook and Jev HTTP clients | `fetch` goes through `Effect.tryPromise`. An HTTP error status becomes a failure. A redirect from the notebook means the Amazon cookie has expired (`SessionExpired`). Jev's 429 and 529 become `JevBusy`, which is retried. A Jev answer of the wrong shape is a failure. |
| Commands (`src/main`) | `BunRuntime.runMain` logs the failure and exits with status 1. A missing environment variable is a `ConfigError` from `Config`, raised when the Layer that reads it is built, before any query runs. |

Code outside these wrappers can still throw. Effect then treats it as a defect:
`runMain` prints the whole cause and exits with status 1.

**A failure inside a transaction rolls back.** Drizzle commits when the
transaction callback resolves and rolls back when it rejects
(`transaction` in `drizzle-orm/libsql/session.js`). Our `transaction` helper
runs the body with `Effect.runPromise`, which rejects on any failure, so a
`DbError` after a write undoes the write (`test/db/helpers.test.ts`):

```ts
transaction(LABEL, db, (tx) =>
  Effect.gen(function* () {
    yield* query(LABEL, () => tx.insert(cardCandidates).values(rows));
    return yield* Effect.fail(dbError("...")); // the insert above is rolled back
  }),
);
```

**Bun reads `.env` on its own.** Running a command or `seed.ts` on the host
connects to the database named there. Try out runtime behaviour in a file
outside the repository.
