// Expected failures are plain readonly values: a `_tag` naming what failed, so a caller can tell
// them apart (Effect.catchTag, Effect.retry's `while`), and a message for whoever runs the command.

export type Failure<Tag extends string> = Readonly<{ _tag: Tag; message: string }>;

/** Builds failures of one tag: `const dbError = failure("DbError"); dbError("...")`. */
export const failure =
  <Tag extends string>(_tag: Tag) =>
  (message: string): Failure<Tag> => ({ _tag, message });

/** The message of anything a library threw or rejected with. */
export const errorMessage = (thrown: unknown): string => (thrown instanceof Error ? thrown.message : String(thrown));
