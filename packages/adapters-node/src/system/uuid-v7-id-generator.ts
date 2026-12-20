import { randomUUIDv7 } from "node:crypto";
import type { IdGenerator } from "@fdash/application";

/** Time-sortable UUIDv7 ids from Node's built-in generator. */
export class UuidV7IdGenerator implements IdGenerator {
  next(): string {
    return randomUUIDv7();
  }
}
