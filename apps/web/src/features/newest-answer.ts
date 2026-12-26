import type { QueryClient, QueryKey } from "@tanstack/react-query";

interface Revisioned {
  readonly revision: number;
}

/**
 * Answers of the core may arrive in another order than it gave them: a slow `GET` after the answer of a change made
 * meanwhile. Called as a request begins, this answers what the query cache is to hold when its answer arrives: that
 * one, or a newer one that came first. One that was there before does not count, whatever its revision: the
 * core's state may have been restored from a backup.
 */
export function newestAnswer<T extends Revisioned>(queries: QueryClient, key: QueryKey): (answer: T) => T {
  const before = queries.getQueryData<T>(key);
  return (answer) => {
    const now = queries.getQueryData<T>(key);
    return now !== undefined && now !== before && now.revision > answer.revision ? now : answer;
  };
}
