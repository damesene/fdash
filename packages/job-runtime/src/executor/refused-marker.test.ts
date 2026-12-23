import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { domainError, err, type VfsPath } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { failureOf, runPlan } from "../test-support/execute-plan.ts";
import { treeOf } from "../test-support/killed-plan.ts";

/** Merges into folders the job may not write itself, though it may write some below them. */

/** Makes `vfs` refuse every change of the entries of its folders `closed`, like a mode of 0555. */
function close(vfs: InMemoryVfs, closed: Set<string>, code: "PERMISSION_DENIED" | "ROOT_READ_ONLY"): void {
  const refused = (path: VfsPath) => closed.has(path.parent()?.toString() ?? "");
  const no = () => err(domainError(code, "Refused by the filesystem"));
  const { write, mkdir, remove, rename, symlink } = vfs;
  vfs.write = async (path, ...rest) => (refused(path) ? no() : write.call(vfs, path, ...rest));
  vfs.mkdir = async (path, ...rest) => (refused(path) ? no() : mkdir.call(vfs, path, ...rest));
  vfs.remove = async (path, ...rest) => (refused(path) ? no() : remove.call(vfs, path, ...rest));
  vfs.symlink = async (path, ...rest) => (refused(path) ? no() : symlink.call(vfs, path, ...rest));
  vfs.rename = async (from, to, ...rest) =>
    refused(from) || refused(to) ? no() : rename.call(vfs, from, to, ...rest);
}

function setup(sameDevice: boolean) {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/x/movies/m.mkv", "movie", 500)
    .seedFile("/x/shows/s1/e1.mkv", "episode", 500);
  const target = new InMemoryVfs({
    rootId: "target" as never,
    clock,
    deviceId: sameDevice ? "media" : "other",
  })
    .seedFile("/x/movies/old.mkv", "old", 500)
    .seedDir("/x/shows/s1");
  return { clock, media, target, roots: new InMemoryRootRegistry([media, target]) };
}

describe("a merge into a folder that cannot be written", () => {
  for (const type of ["copy", "move"] as const) {
    for (const sameDevice of [true, false]) {
      for (const code of ["PERMISSION_DENIED", "ROOT_READ_ONLY"] as const) {
        it(`${type === "copy" ? "copies" : "moves"} what goes below it, ${sameDevice ? "one device" : "two devices"}, ${code}`, async () => {
          const env = setup(sameDevice);
          close(env.target, new Set(["/target/x", "/target/x/shows"]), code);
          const run = await runPlan(env, [{ type, from: p("/media/x"), to: p("/target/x") }]);
          expect(run.outcome).toMatchObject({ status: "succeeded" });
          expect(await treeOf([env.target])).toEqual({
            "/target/x": "directory",
            "/target/x/movies": "directory",
            "/target/x/movies/m.mkv": "file movie",
            "/target/x/movies/old.mkv": "file old",
            "/target/x/shows": "directory",
            "/target/x/shows/s1": "directory",
            "/target/x/shows/s1/e1.mkv": "file episode",
          });
          expect(env.media.exists("/x")).toBe(type === "copy");
        });
      }
    }

    it(`ends a ${type} whose files are all skipped`, async () => {
      const env = setup(false);
      env.target.seedFile("/x/movies/m.mkv", "mine", 500).seedFile("/x/shows/s1/e1.mkv", "mine", 500);
      const folders = ["/target/x", "/target/x/movies", "/target/x/shows", "/target/x/shows/s1"];
      close(env.target, new Set(folders), "PERMISSION_DENIED");
      const before = await treeOf([env.media, env.target]);
      const run = await runPlan(env, [{ type, from: p("/media/x"), to: p("/target/x") }], { policy: "skip" });
      expect(run.outcome).toMatchObject({ status: "succeeded", result: { itemsSkipped: 2 } });
      expect(await treeOf([env.media, env.target])).toEqual(before);
    });

    it(`resumes a ${type}, also after a question`, async () => {
      const env = setup(false);
      close(env.target, new Set(["/target/x"]), "PERMISSION_DENIED");
      env.target.seedFile("/x/movies/m.mkv", "an older one", 1);
      const operations = [{ type, from: p("/media/x"), to: p("/target/x") }] as const;
      const answers = [{ questionId: "q", resolution: "overwrite" as const, applyToAll: false }];
      const seen: string[] = [];
      const onAsked = async () => {
        seen.push(...Object.keys(await treeOf([env.target])).filter((path) => path.includes(".fdash-")));
      };
      const first = await runPlan(env, [...operations], { answers, onAsked, onEnded: () => false });
      const second = await runPlan(env, [...operations], { recorded: first.recorded });
      expect(second.outcome).toMatchObject({ status: "succeeded" });
      expect(seen).toEqual([]);
      expect(env.target.readText("/x/movies/m.mkv")).toBe("movie");
      expect(env.target.readText("/x/shows/s1/e1.mkv")).toBe("episode");
      expect(Object.keys(await treeOf([env.target])).join()).not.toContain(".fdash-");
    });
  }

  it("still fails when something has to be made in it", async () => {
    const env = setup(false);
    env.media.seedFile("/x/new.txt", "new", 500);
    close(env.target, new Set(["/target/x"]), "PERMISSION_DENIED");
    const run = await runPlan(env, [{ type: "copy", from: p("/media/x"), to: p("/target/x") }]);
    expect(failureOf(run)).toBe("PERMISSION_DENIED");
  });
});

describe("a move of folders alone into one that cannot be written", () => {
  for (const identities of ["own", "none"] as const) {
    it(`keeps them when they may be the target itself, with ${identities} identities`, async () => {
      const clock = new FakeClock(1_000);
      const disk = new InMemoryVfs({ rootId: "disk" as never, clock, identities }).seedDir("/x/empty");
      const mountOf = { vfs: disk, path: "/" };
      const pool = new InMemoryVfs({ rootId: "pool" as never, clock, deviceId: "pool", mountOf, identities });
      close(pool, new Set(["/pool/x", "/pool/x/empty"]), "ROOT_READ_ONLY");
      const before = await treeOf([disk]);
      const env = { clock, roots: new InMemoryRootRegistry([disk, pool]) };
      const run = await runPlan(env, [{ type: "move", from: p("/disk/x"), to: p("/pool/x") }]);
      expect(failureOf(run)).toBe("ROOT_READ_ONLY");
      expect(await treeOf([disk])).toEqual(before);
    });
  }
});

describe("a folder into the one above it, which cannot be written", () => {
  it("goes there, because that ends", async () => {
    const disk = new InMemoryVfs({ rootId: "disk" as never, clock: new FakeClock(1_000) })
      .seedFile("/top/sub/sub/f.txt", "f", 500)
      .seedFile("/top/other/o.txt", "o", 500);
    close(disk, new Set(["/disk/top"]), "PERMISSION_DENIED");
    const env = { clock: new FakeClock(1_000), roots: new InMemoryRootRegistry([disk]) };
    const run = await runPlan(env, [{ type: "copy", from: p("/disk/top/sub"), to: p("/disk/top") }]);
    expect(run.outcome).toMatchObject({ status: "succeeded" });
    expect(disk.readText("/top/sub/f.txt")).toBe("f");
  });
});

describe("a folder into itself below a folder that cannot be written", () => {
  for (const identities of ["own", "none"] as const) {
    for (const type of ["copy", "move"] as const) {
      for (const asked of [false, true]) {
        it(`refuses the ${type} with ${identities} identities${asked ? ", after a question" : ""}`, async () => {
          const clock = new FakeClock(1_000);
          const nameRules = { charset: "windows", requiresUtf8: true, maxLength: 255 } as const;
          const disk = new InMemoryVfs({ rootId: "disk" as never, clock, identities })
            .seedFile(asked ? "/show/a?b" : "/show/a_b", "asked about", 500)
            .seedFile("/show/s1/e1.mkv", "episode", 500)
            // The target: it refuses the marker, only `s1` and `deep/in` below it accept one.
            .seedDir("/show/into/s1")
            .seedFile("/show/deep/in/f.txt", "f", 500)
            .seedDir("/show/into/deep/in");
          const pool = new InMemoryVfs({
            rootId: "pool" as never,
            clock,
            deviceId: "pool",
            capabilities: { nameRules },
            mountOf: { vfs: disk, path: "/" },
            identities,
          });
          close(pool, new Set(["/pool/show/into", "/pool/show/into/deep"]), "PERMISSION_DENIED");
          const before = await treeOf([disk]);
          const run = await runPlan(
            { clock, roots: new InMemoryRootRegistry([disk, pool]) },
            [{ type, from: p("/disk/show"), to: p("/pool/show/into") }],
            { policy: "overwrite", answers: [{ questionId: "q", resolution: "skip", applyToAll: true }] },
          );
          expect(failureOf(run)).toBe("CYCLE");
          expect(run.questions).toHaveLength(asked ? 1 : 0);
          expect(await treeOf([disk])).toEqual(before);
        });
      }
    }
  }
});
