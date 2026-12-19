/** Unique, time-sortable identifiers (UUIDv7 in the default adapter). */
export interface IdGenerator {
  next(): string;
}
