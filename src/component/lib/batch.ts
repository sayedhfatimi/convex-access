/** Rows one mutation call may touch, across every table it works on. */
export const BATCH = 500;

export type Phase = {
  /** Up to `n` rows still to do; processed rows must leave this query. */
  take: (n: number) => Promise<number>;
  /** Process up to `n` rows and return how many were handled. */
  run: (n: number) => Promise<number>;
};

/** One unit of batched work over rows of type `D`. */
export function phase<D>(
  rows: (n: number) => Promise<D[]>,
  handle: (row: D) => Promise<void>,
): Phase {
  return {
    take: async (n) => (await rows(n)).length,
    run: async (n) => {
      const batch = await rows(n);
      for (const row of batch) await handle(row);
      return batch.length;
    },
  };
}

/**
 * Run phases in order within a shared row budget. `more` is true only when the
 * budget ran out and a phase still has rows (checked after the work).
 */
export async function runPhases(
  phases: Phase[],
  budget = BATCH,
): Promise<{ changed: number; more: boolean }> {
  let left = budget;
  let changed = 0;
  for (const p of phases) {
    if (left <= 0) break;
    const done = await p.run(left);
    left -= done;
    changed += done;
  }
  let more = false;
  if (left <= 0) {
    for (const p of phases) {
      if ((await p.take(1)) > 0) {
        more = true;
        break;
      }
    }
  }
  return { changed, more };
}
