/** Fewest workers: what a 3-core machine and the CI runners use. */
const MIN_WORKERS = 3;
/** Most workers: on 16 threads 12 were no faster than 8, and every process test starts more processes. */
const MAX_WORKERS = 8;

/**
 * How many Vitest workers a machine with `threads` hardware threads runs: three quarters of them,
 * between 3 and 8, so ESLint and the processes the tests start keep some. `override` (the
 * environment variable `FDASH_TEST_WORKERS`) wins, e.g. while another heavy run shares the machine.
 */
export function testWorkers(threads: number, override?: string): number {
  if (override !== undefined && override !== "") {
    const workers = Number(override);
    if (!Number.isInteger(workers) || workers < 1) {
      throw new Error(`FDASH_TEST_WORKERS must be a whole number from 1, got '${override}'`);
    }
    return workers;
  }
  return Math.min(MAX_WORKERS, Math.max(MIN_WORKERS, Math.floor(threads * 0.75)));
}
