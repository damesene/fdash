import { type JobId, mountSpecOf, type RootId } from "@fdash/domain";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  acquireMount,
  EMPTY_MOUNT_TABLE,
  expiredMounts,
  holderKey,
  type MountTable,
  releaseHolder,
  removeMount,
  setClientMounts,
} from "./mount-table.ts";

const outer = "media:/a.zip//acme-zip.zip" as RootId;
const inner = "media:/a.zip//acme-zip.zip:/b.tar//acme-tar.tar" as RootId;
const other = "media:/c.zip//acme-zip.zip" as RootId;
const job = { kind: "job", id: "j1" as JobId } as const;

describe("mount table", () => {
  it("keeps a mount while a client or a job holds it and expires it after the grace period", () => {
    let table = setClientMounts(EMPTY_MOUNT_TABLE, "c1", [outer], 0);
    table = acquireMount(table, outer, job);
    table = setClientMounts(table, "c1", [], 10);
    expect(expiredMounts(table, 10_000, 1000)).toEqual([]);
    table = releaseHolder(table, job, 20);
    expect(table.entries.get(outer)?.idleSince).toBe(20);
    expect(expiredMounts(table, 1019, 1000)).toEqual([]);
    expect(expiredMounts(table, 1020, 1000)).toEqual([outer]);
  });

  it("makes a nested mount hold its parent, and releases the parent when the child goes", () => {
    let table = setClientMounts(EMPTY_MOUNT_TABLE, "c1", [inner], 0);
    expect(table.entries.get(outer)?.holders.has(holderKey({ kind: "mount", rootId: inner }))).toBe(true);
    table = setClientMounts(table, "c1", [], 5);
    expect(expiredMounts(table, 100, 50)).toEqual([inner]);
    const after = removeMount(table, inner, 100);
    expect(after.removed).toEqual([inner]);
    expect(after.table.entries.get(outer)?.idleSince).toBe(100);
  });

  it("removes nested mounts with their parent (plugin disabled, archive deleted)", () => {
    const table = setClientMounts(EMPTY_MOUNT_TABLE, "c1", [inner, other], 0);
    const { table: next, removed } = removeMount(table, outer, 1);
    expect(removed).toEqual([inner, outer]);
    expect([...next.entries.keys()]).toEqual([other]);
  });

  it("ignores configured roots", () => {
    expect(acquireMount(EMPTY_MOUNT_TABLE, "media" as RootId, job).entries.size).toBe(0);
  });

  it("keeps its invariants under any sequence of changes (property)", async () => {
    const ids = [outer, inner, other, "media:/c.zip//acme-zip.zip:/d.zip//acme-zip.zip" as RootId];
    const action = fc.oneof(
      fc.record({
        op: fc.constant("client" as const),
        client: fc.constantFrom("c1", "c2"),
        roots: fc.subarray(ids),
      }),
      fc.record({
        op: fc.constant("acquireJob" as const),
        job: fc.constantFrom("j1", "j2"),
        root: fc.constantFrom(...ids),
      }),
      fc.record({ op: fc.constant("releaseJob" as const), job: fc.constantFrom("j1", "j2") }),
      fc.record({ op: fc.constant("sweep" as const) }),
      fc.record({ op: fc.constant("remove" as const), root: fc.constantFrom(...ids) }),
    );
    await fc.assert(
      fc.property(fc.array(action, { maxLength: 40 }), (actions) => {
        let table: MountTable = EMPTY_MOUNT_TABLE;
        let now = 0;
        for (const a of actions) {
          now += 10;
          switch (a.op) {
            case "client":
              table = setClientMounts(table, a.client, a.roots, now);
              break;
            case "acquireJob":
              table = acquireMount(table, a.root, { kind: "job", id: a.job as JobId });
              break;
            case "releaseJob":
              table = releaseHolder(table, { kind: "job", id: a.job as JobId }, now);
              break;
            case "sweep":
              for (const id of expiredMounts(table, now, 15)) {
                expect(table.entries.get(id)?.holders.size ?? 0).toBe(0);
                table = removeMount(table, id, now).table;
              }
              break;
            case "remove":
              table = removeMount(table, a.root, now).table;
              break;
          }
          for (const entry of table.entries.values()) {
            expect(entry.idleSince === undefined).toBe(entry.holders.size > 0);
            const parent =
              mountSpecOf(entry.spec.source.rootId) === undefined ? undefined : entry.spec.source.rootId;
            if (parent !== undefined) {
              expect(
                table.entries.get(parent)?.holders.has(holderKey({ kind: "mount", rootId: entry.rootId })),
              ).toBe(true);
            }
            for (const key of entry.holders) {
              if (key.startsWith("mount:")) {
                expect(table.entries.has(key.slice("mount:".length) as RootId)).toBe(true);
              }
            }
          }
        }
      }),
    );
  });
});
