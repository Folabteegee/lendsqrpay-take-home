/** Runs work over items, at most `limit` at a time. Rejects with the first error once running work has stopped. */
export async function mapConcurrently<T>(items: readonly T[], limit: number, work: (item: T) => Promise<unknown>): Promise<void> {
  const queue = items[Symbol.iterator]();
  let failure: { error: unknown } | undefined;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (let next = queue.next(); !next.done && !failure; next = queue.next()) {
        try {
          await work(next.value);
        } catch (error) {
          failure ??= { error };
        }
      }
    }),
  );
  if (failure) {
    throw failure.error;
  }
}
