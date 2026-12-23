import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { domainError, err, type Operation } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { failureOf, runPlan } from "../test-support/execute-plan.ts";

/** What a move and a copy do in which order, so that nothing is lost when a step fails. */
function setup(targetCaseSensitive = true) {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities: { supportsSymlinks: true } })
    .seedFile("/a.txt", "aaaa", 500)
    .seedFile("/b.txt", "bb", 500)
    .seedDir("/in");
  const backup = new InMemoryVfs({
    rootId: "backup" as never,
    clock,
    capabilities: { supportsSymlinks: true, caseSensitive: targetCaseSensitive },
  });
  return { clock, media, backup, roots: new InMemoryRootRegistry([media, backup]) };
}

const move = (from: string, to: string): Operation => ({ type: "move", from: p(from), to: p(to) });
const copy = (from: string, to: string): Operation => ({ type: "copy", from: p(from), to: p(to) });

describe("the order of steps", () => {
  it("records steps before anything changes", async () => {
    const env = setup();
    const run = await runPlan(env, [copy("/media/a.txt", "/backup/a.txt")], {
      onIntended: (steps) => {
        expect(steps.map((step) => step.target.toString())).toEqual(["/backup/a.txt"]);
        expect(env.backup.readText("/a.txt")).toBeUndefined();
        return undefined;
      },
    });
    expect(run.intended).toHaveLength(1);
  });

  it("keeps every source when the copies cannot be synced to disk", async () => {
    const env = setup();
    env.backup.sync = async () => err(domainError("IO_ERROR", "The disk failed"));
    const run = await runPlan(env, [
      move("/media/a.txt", "/backup/a.txt"),
      move("/media/b.txt", "/backup/b.txt"),
    ]);
    expect(failureOf(run)).toBe("IO_ERROR");
    expect(env.media.readText("/a.txt")).toBe("aaaa");
    expect(env.media.readText("/b.txt")).toBe("bb");
  });

  it("finishes the files it copied when the job is cancelled, checksums included", async () => {
    const env = setup();
    let cancelled = false;
    const sync = env.backup.sync.bind(env.backup);
    env.backup.sync = async (paths) => {
      cancelled = true;
      return sync(paths);
    };
    const run = await runPlan(
      env,
      [move("/media/a.txt", "/backup/a.txt"), move("/media/b.txt", "/backup/b.txt")],
      { verifyChecksum: true, cancelled: () => cancelled },
    );
    // Nothing was left to do.
    expect(run.outcome.status).toBe("succeeded");
    for (const [name, text] of [
      ["/a.txt", "aaaa"],
      ["/b.txt", "bb"],
    ] as const) {
      expect(env.backup.readText(name)).toBe(text);
      expect(env.media.readText(name)).toBeUndefined();
    }
  });

  it("does not wait for the checksum of a large file when the job is cancelled", async () => {
    const env = setup();
    env.media.seedFile("/large", new Uint8Array(8 * 1024 * 1024 + 1), 500);
    let cancelled = false;
    let readAfter = 0;
    const read = env.media.read.bind(env.media);
    env.media.read = async (path, range) => {
      const data = await read(path, range);
      if (!cancelled || !data.ok) return data;
      const chunks = data.value;
      return {
        ok: true,
        value: (async function* () {
          for await (const chunk of chunks) {
            readAfter += chunk.byteLength;
            yield chunk;
          }
        })(),
      };
    };
    const sync = env.backup.sync.bind(env.backup);
    env.backup.sync = async (paths) => {
      cancelled = true;
      return sync(paths);
    };
    const run = await runPlan(env, [move("/media/large", "/backup/large")], {
      verifyChecksum: true,
      cancelled: () => cancelled,
    });
    expect(run.outcome.status).toBe("cancelled");
    expect(readAfter).toBeLessThan(1024 * 1024);
    // Not verified, so both stay.
    expect(env.media.exists("/large") && env.backup.exists("/large")).toBe(true);
  });

  it("keeps a source that changed while it was moved", async () => {
    const env = setup();
    const sync = env.backup.sync.bind(env.backup);
    env.backup.sync = async (paths) => {
      env.media.seedFile("/a.txt", "written meanwhile", 900);
      return sync(paths);
    };
    const run = await runPlan(env, [move("/media/a.txt", "/backup/a.txt")]);
    expect(run.outcome).toMatchObject({
      status: "failed",
      error: { code: "IO_ERROR", details: { reason: "sourceChanged" } },
    });
    expect(env.media.readText("/a.txt")).toBe("written meanwhile");
  });

  it("finishes the files before a failing one", async () => {
    const env = setup();
    const run = await runPlan(env, [
      move("/media/a.txt", "/backup/a.txt"),
      move("/media/missing.txt", "/backup/missing.txt"),
      move("/media/b.txt", "/backup/b.txt"),
    ]);
    expect(failureOf(run)).toBe("NOT_FOUND");
    expect(env.backup.readText("/a.txt")).toBe("aaaa");
    expect(env.media.readText("/a.txt")).toBeUndefined();
    expect(env.media.readText("/b.txt")).toBe("bb");
  });

  it("lets an operation see the result of the one before", async () => {
    const env = setup();
    const run = await runPlan(env, [
      move("/media/a.txt", "/media/in/a.txt"),
      { type: "rename", path: p("/media/in/a.txt"), newName: "c.txt" as never },
      copy("/media/in/c.txt", "/backup/c.txt"),
      move("/media/b.txt", "/media/a.txt"),
    ]);
    expect(run.outcome.status).toBe("succeeded");
    expect(env.media.readText("/in/c.txt")).toBe("aaaa");
    expect(env.backup.readText("/c.txt")).toBe("aaaa");
    expect(env.media.readText("/a.txt")).toBe("bb");
  });

  it("numbers files that meet at one target one after the other", async () => {
    const env = setup(false);
    env.media.seedFile("/in/A.txt", "other", 500).seedFile("/in/x/a.txt", "third", 500);
    const run = await runPlan(
      env,
      [
        copy("/media/a.txt", "/backup/a.txt"),
        copy("/media/in/A.txt", "/backup/A.txt"),
        copy("/media/in/x/a.txt", "/backup/a.txt"),
      ],
      { policy: "rename" },
    );
    expect(run.outcome.status).toBe("succeeded");
    expect(env.backup.readText("/a.txt")).toBe("aaaa");
    expect(env.backup.readText("/A (2).txt")).toBe("other");
    expect(env.backup.readText("/a (3).txt")).toBe("third");
  });

  it("keeps the old target when the link replacing it cannot be put in place", async () => {
    const env = setup();
    env.media.seedFile("/link", "old", 500);
    await env.media.symlink(p("/media/in/link"), p("/media/a.txt"));
    const rename = env.media.rename.bind(env.media);
    env.media.rename = async (from, to, options) =>
      to.name === "link" ? err(domainError("IO_ERROR", "The disk failed")) : rename(from, to, options);
    const run = await runPlan(env, [copy("/media/in/link", "/media/link")], { policy: "overwrite" });
    expect(failureOf(run)).toBe("IO_ERROR");
    expect(env.media.readText("/link")).toBe("old");
    const listed = await env.media.list(p("/media"));
    expect(listed.ok && listed.value.entries.some((entry) => entry.name.startsWith(".fdash-"))).toBe(false);
  });

  for (const known of [true, false]) {
    it(`renames and moves an item to another case of its name ${known ? "with" : "without"} identities`, async () => {
      const env = setup(false);
      env.backup.seedFile("/a.txt", "content", 500).seedFile("/Dir/b.txt", "inside", 500);
      if (!known) {
        const stat = env.backup.stat.bind(env.backup);
        env.backup.stat = async (path) => {
          const entry = await stat(path);
          if (!entry.ok) return entry;
          const { identity: _unknown, ...rest } = entry.value;
          return { ok: true, value: rest };
        };
      }
      const run = await runPlan(env, [
        { type: "rename", path: p("/backup/a.txt"), newName: "A.txt" as never },
        move("/backup/A.txt", "/backup/A.TXT"),
        move("/backup/Dir", "/backup/dir"),
      ]);
      expect(run.outcome.status).toBe("succeeded");
      expect(run.questions).toEqual([]);
      const listed = await env.backup.list(p("/backup"));
      expect(listed.ok && listed.value.entries.map((entry) => entry.name).sort()).toEqual(["A.TXT", "dir"]);
      expect(env.backup.readText("/A.TXT")).toBe("content");
      expect(env.backup.readText("/dir/b.txt")).toBe("inside");
    });
  }
});
