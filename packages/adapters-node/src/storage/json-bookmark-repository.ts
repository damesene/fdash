import type { Bookmark, BookmarkRepository, Revisioned } from "@fdash/application";
import { VfsPathSchema } from "@fdash/contracts";
import { type DomainError, err, ok, type Result, type UserId } from "@fdash/domain";
import { z } from "zod";
import { fromPathDto, toPathDto } from "../wire/path-dto.ts";
import { PerUserJsonFile, revisionConflict } from "./per-user-json-file.ts";
import { defineVersionedFormat } from "./versioned-format.ts";

/** The stored shape of `users/<userId>/bookmarks.json` (ADR-0018, ADR-0019). */
const StoredBookmarksSchema = z.object({
  revision: z.int().positive(),
  bookmarks: z.array(z.object({ path: VfsPathSchema, label: z.string().optional() })),
});

type Stored = z.output<typeof StoredBookmarksSchema>;

const BOOKMARKS_FORMAT = defineVersionedFormat({
  name: "bookmarks",
  schema: StoredBookmarksSchema,
  currentVersion: 1,
  migrations: {},
});

/**
 * Bookmarks as one JSON file per user (`users/<userId>/bookmarks.json`): the list in the user's
 * order with one revision. Changes of one user run one after another and are written atomically.
 */
export class JsonBookmarkRepository implements BookmarkRepository {
  readonly #file: PerUserJsonFile<Revisioned<readonly Bookmark[]>, Stored>;

  /** @param folder The configuration folder, which holds `users/`. */
  constructor(folder: string) {
    this.#file = new PerUserJsonFile({
      folder,
      fileName: "bookmarks.json",
      what: "bookmarks",
      format: BOOKMARKS_FORMAT,
      empty: { value: [], revision: 0 },
      fromStored,
      toStored,
    });
  }

  get(userId: UserId): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>> {
    return this.#file.read(userId);
  }

  replace(
    userId: UserId,
    bookmarks: readonly Bookmark[],
    baseRevision: number,
  ): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>> {
    return this.#file.update(userId, (current) =>
      current.revision === baseRevision
        ? ok({ value: [...bookmarks], revision: current.revision + 1 })
        : err(revisionConflict("bookmarks", current.revision)),
    );
  }

  /** Checks every stored bookmark file at startup (brief 10.2). */
  verifyAll(): Promise<Result<void, DomainError>> {
    return this.#file.verifyAll();
  }
}

function fromStored(stored: Stored): Result<Revisioned<readonly Bookmark[]>, string> {
  const bookmarks: Bookmark[] = [];
  for (const { path, label } of stored.bookmarks) {
    const parsed = fromPathDto(path);
    if (!parsed.ok) return err(parsed.error.message);
    bookmarks.push(label === undefined ? { path: parsed.value } : { path: parsed.value, label });
  }
  return ok({ value: bookmarks, revision: stored.revision });
}

function toStored(bookmarks: Revisioned<readonly Bookmark[]>): Stored {
  return {
    revision: bookmarks.revision,
    bookmarks: bookmarks.value.map(({ path, label }) =>
      label === undefined ? { path: toPathDto(path) } : { path: toPathDto(path), label },
    ),
  };
}
