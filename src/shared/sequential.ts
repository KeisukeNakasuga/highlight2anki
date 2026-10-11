// Runs async work one item at a time, in order, without loops or mutable accumulators.
// For effects that must not overlap: writes inside one transaction, rate-limited API calls.

/** Applies `f` to each item in turn, waiting for each before starting the next. */
export const mapSequential = <T, U>(
  items: readonly T[],
  f: (item: T, index: number) => Promise<U>,
): Promise<readonly U[]> =>
  items.reduce<Promise<readonly U[]>>(
    async (done, item, index) => [...(await done), await f(item, index)],
    Promise.resolve([]),
  );
