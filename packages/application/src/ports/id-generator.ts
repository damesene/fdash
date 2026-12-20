/**
 * Unique identifiers that sort by creation time at millisecond resolution (UUIDv7 in the default
 * adapter). Ids created within the same millisecond have no defined order; callers that need a
 * total order sort by timestamp first.
 */
export interface IdGenerator {
  next(): string;
}
