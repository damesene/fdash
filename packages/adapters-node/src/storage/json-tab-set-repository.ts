import type { TabSet, TabSetRepository } from "@fdash/application";
import { VfsPathSchema } from "@fdash/contracts";
import {
  type DomainError,
  domainError,
  err,
  ok,
  type Result,
  type UserId,
  type VfsPath,
} from "@fdash/domain";
import { z } from "zod";
import { fromPathDto, toPathDto } from "../wire/path-dto.ts";
import { PerUserJsonFile, revisionConflict } from "./per-user-json-file.ts";
import { defineVersionedFormat } from "./versioned-format.ts";

/** The stored shape of `users/<userId>/tab-sets.json` (brief 10.2, ADR-0018, ADR-0019). */
const StoredTabSetsSchema = z.object({
  tabSets: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      panels: z.tuple([z.array(VfsPathSchema), z.array(VfsPathSchema)]),
      updatedAt: z.int().nonnegative(),
      revision: z.int().positive(),
    }),
  ),
});

type Stored = z.output<typeof StoredTabSetsSchema>;

const TAB_SETS_FORMAT = defineVersionedFormat({
  name: "tab-sets",
  schema: StoredTabSetsSchema,
  currentVersion: 1,
  migrations: {},
});

/** A tab set as kept in a user's file, which already names its owner. */
type OwnTabSet = Omit<TabSet, "ownerId">;

/**
 * Saved tab sets as one JSON file per user (`users/<userId>/tab-sets.json`), each set with its own
 * revision. Changes of one user run one after another and are written atomically.
 */
export class JsonTabSetRepository implements TabSetRepository {
  readonly #file: PerUserJsonFile<readonly OwnTabSet[], Stored>;

  /** @param folder The configuration folder, which holds `users/`. */
  constructor(folder: string) {
    this.#file = new PerUserJsonFile({
      folder,
      fileName: "tab-sets.json",
      what: "tab sets",
      format: TAB_SETS_FORMAT,
      empty: [],
      fromStored,
      toStored,
    });
  }

  async list(ownerId: UserId): Promise<Result<readonly TabSet[], DomainError>> {
    const sets = await this.#file.read(ownerId);
    return sets.ok ? ok(sets.value.map((set) => ({ ...set, ownerId }))) : sets;
  }

  async save(
    ownerId: UserId,
    tabSet: Omit<TabSet, "revision">,
    baseRevision: number | undefined,
  ): Promise<Result<TabSet, DomainError>> {
    if (tabSet.ownerId !== ownerId) {
      return err(domainError("VALIDATION_ERROR", "Tab set owner mismatch"));
    }
    const { ownerId: _owner, ...own } = tabSet;
    let stored: OwnTabSet | undefined;
    const saved = await this.#file.update(ownerId, (sets) => {
      const existing = sets.find((set) => set.id === tabSet.id);
      if (existing === undefined && baseRevision !== undefined) {
        return err(domainError("NOT_FOUND", "Tab set not found", { id: tabSet.id }));
      }
      if (existing !== undefined && existing.revision !== baseRevision) {
        return err(revisionConflict("tab set", existing.revision));
      }
      stored = { ...own, revision: (existing?.revision ?? 0) + 1 };
      const next = stored;
      return ok(
        existing === undefined ? [...sets, next] : sets.map((set) => (set.id === tabSet.id ? next : set)),
      );
    });
    if (!saved.ok) return saved;
    return stored === undefined
      ? err(domainError("IO_ERROR", "The tab set was not stored"))
      : ok({ ...stored, ownerId });
  }

  async delete(ownerId: UserId, id: string, baseRevision: number): Promise<Result<void, DomainError>> {
    const deleted = await this.#file.update(ownerId, (sets) => {
      const existing = sets.find((set) => set.id === id);
      if (existing === undefined) return err(domainError("NOT_FOUND", "Tab set not found", { id }));
      if (existing.revision !== baseRevision) return err(revisionConflict("tab set", existing.revision));
      return ok(sets.filter((set) => set.id !== id));
    });
    return deleted.ok ? ok() : deleted;
  }

  /** Checks every stored tab set file at startup (brief 10.2). */
  verifyAll(): Promise<Result<void, DomainError>> {
    return this.#file.verifyAll();
  }
}

function fromStored(stored: Stored): Result<readonly OwnTabSet[], string> {
  const sets: OwnTabSet[] = [];
  for (const set of stored.tabSets) {
    const left = pathsFrom(set.panels[0]);
    if (!left.ok) return left;
    const right = pathsFrom(set.panels[1]);
    if (!right.ok) return right;
    sets.push({ ...set, panels: [left.value, right.value] });
  }
  return ok(sets);
}

function pathsFrom(dtos: readonly z.output<typeof VfsPathSchema>[]): Result<readonly VfsPath[], string> {
  const paths: VfsPath[] = [];
  for (const dto of dtos) {
    const path = fromPathDto(dto);
    if (!path.ok) return err(path.error.message);
    paths.push(path.value);
  }
  return ok(paths);
}

function toStored(sets: readonly OwnTabSet[]): Stored {
  return {
    tabSets: sets.map((set) => ({
      id: set.id,
      name: set.name,
      panels: [set.panels[0].map(toPathDto), set.panels[1].map(toPathDto)],
      updatedAt: set.updatedAt,
      revision: set.revision,
    })),
  };
}
