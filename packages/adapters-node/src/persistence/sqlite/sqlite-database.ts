import { DatabaseSync } from "node:sqlite";

/**
 * A `node:sqlite` connection configured for fdash: WAL journal, a busy timeout, foreign keys and
 * `synchronous=NORMAL` (safe with WAL, much faster than FULL). Only the server process opens the
 * database (single writer).
 */
export class SqliteDatabase {
  readonly connection: DatabaseSync;

  private constructor(connection: DatabaseSync) {
    this.connection = connection;
  }

  static open(file: string): SqliteDatabase {
    const connection = new DatabaseSync(file);
    connection.exec("PRAGMA journal_mode = WAL");
    connection.exec("PRAGMA busy_timeout = 5000");
    connection.exec("PRAGMA foreign_keys = ON");
    connection.exec("PRAGMA synchronous = NORMAL");
    return new SqliteDatabase(connection);
  }

  /**
   * Runs `work` in a transaction: committed when it returns, rolled back when it throws (the error
   * is rethrown). Synchronous on purpose: `node:sqlite` is synchronous and an `await` inside a
   * transaction would let other work interleave.
   */
  transaction<T>(work: () => T): T {
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.connection.exec("COMMIT");
      return result;
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }

  pragma(name: string): unknown {
    const row = this.connection.prepare(`PRAGMA ${name}`).get();
    return row === undefined ? undefined : Object.values(row)[0];
  }

  close(): void {
    this.connection.close();
  }
}
