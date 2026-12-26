import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { ApiError } from "@fdash-app/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { coreWithRepository } from "../harness/plugin-repositories.ts";
import { INDEX, indexOf } from "../harness/plugin-repositories-server.ts";
import { killAndWait, processesWith } from "../harness/processes.ts";
import { refusal } from "../harness/requests.ts";
import { until } from "../harness/until.ts";

const FETCHER = "--fdash-fetch-plugin";

/** What a repository can do wrong (ADR-0047): the core says it, keeps what it knew and installs nothing. */
describe("a plugin repository that answers wrongly", { timeout: 90_000 }, () => {
  const { repository, core, packageOf, list, refresh, download, stage, versions } = coreWithRepository();

  let good: Buffer<ArrayBuffer>;
  beforeEach(async () => {
    good = await packageOf({ id: "tidy", version: "1.0.0" });
    repository.serve(INDEX, indexOf({ id: "tidy", versions: [repository.publish("1.0.0", good)] }));
    expect((await refresh()).problem).toBeUndefined();
  });

  it("keeps the index known before and says what is wrong", async () => {
    const known = await list();
    const problem = async (content: string) => {
      repository.serve(INDEX, content);
      const read = await refresh();
      expect(read.plugins).toEqual(known.plugins);
      expect(read.readAt).toBe(known.readAt);
      return read.problem;
    };
    expect(await problem("<html>")).toBe("invalidIndex");
    expect(await problem('{"formatVersion":1}')).toBe("invalidIndex");
    expect(await problem('{"formatVersion":2,"plugins":{}}')).toBe("unknownFormat");
    expect(await problem(`"${"x".repeat(1024 * 1024)}"`)).toBe("tooLarge");
    repository.answer(INDEX, (_, response) => response.writeHead(500).end());
    expect((await refresh()).problem).toBe("serverError");
    repository.answer(INDEX, (request) => request.socket.destroy());
    expect((await refresh()).problem).toBe("unreachable");
    repository.remove(INDEX);
    expect((await refresh()).problem).toBe("notAvailable");
  });

  it("leads elsewhere only to https and not in circles", async () => {
    const leads = (location: string) => {
      repository.answer(INDEX, (_, response) => response.writeHead(302, { location }).end());
      return refresh();
    };
    repository.serve("/moved.json", indexOf({ id: "moved", versions: [] }));
    expect(versions(await leads("/moved.json"), "moved")).toEqual([]);
    expect((await leads("http://plugins.example/index.json")).problem).toBe("refusedAddress");
    expect((await leads("file:///index.json")).problem).toBe("refusedAddress");
    const before = repository.asked.length;
    expect((await leads(INDEX)).problem).toBe("refusedAddress");
    expect(repository.asked).toHaveLength(before + 6);
  });

  /** Offers the plugin `tidy` with these fields of its package and answers the refusal of its download. */
  const refused = async (
    other: Readonly<Record<string, unknown>>,
    status: number,
    code: string,
  ): Promise<ApiError["error"]> => {
    const entry = repository.publish("1.0.0", good) as { package: object };
    const changed = { ...entry, package: { ...entry.package, ...other } };
    repository.serve(INDEX, indexOf({ id: "tidy", versions: [changed] }));
    await refresh();
    const error = await refusal(await download("tidy", "1.0.0"), status, code);
    // A refusal that comes before the first bytes leaves not even the folder.
    const staging = join(core().config, "plugins/.staging");
    await mkdir(staging, { recursive: true });
    expect(await readdir(staging)).toEqual([]);
    return error;
  };

  it("gives no package that is not the one of the index", async () => {
    const checksum = await refused({ sha256: "0".repeat(64) }, 400, "VALIDATION_ERROR");
    expect(checksum.details).toEqual({ problem: "wrongChecksum" });
    const size = await refused({ size: good.length + 1 }, 400, "VALIDATION_ERROR");
    expect(size.details).toEqual({ problem: "wrongSize" });
    // Without a length the size is known only at the end.
    const send = (bytes: Buffer) =>
      repository.answer("/chunked", (_, response) => {
        response.writeHead(200);
        response.write(bytes.subarray(0, 10));
        response.end(bytes.subarray(10));
      });
    const chunked = { url: repository.link("/chunked") };
    send(Buffer.concat([good, Buffer.alloc(1)]));
    expect((await refused(chunked, 400, "VALIDATION_ERROR")).details).toEqual({ problem: "wrongSize" });
    send(good.subarray(0, good.length - 1));
    expect((await refused(chunked, 400, "VALIDATION_ERROR")).details).toEqual({ problem: "wrongSize" });
    const gone = await refused({ url: repository.link("/gone") }, 404, "NOT_FOUND");
    expect(gone.details).toEqual({ problem: "notAvailable" });
  });

  it("gives no package whose manifest says something else than the index", async () => {
    const entries = [
      { id: "tidy", versions: [repository.publish("1.0.1", good)] },
      { id: "other", versions: [repository.publish("1.0.0", good)] },
    ];
    repository.serve(INDEX, indexOf(...entries));
    await refresh();
    for (const [id, version] of [
      ["tidy", "1.0.1"],
      ["other", "1.0.0"],
    ] as const) {
      const { message } = await refusal(await download(id, version), 400, "VALIDATION_ERROR");
      expect(message).toContain("tidy 1.0.0");
    }
    // The index says that it fits, the package does not.
    const misfit = await packageOf({ id: "tidy", version: "1.0.0", api: "^99.0.0" });
    repository.serve(INDEX, indexOf({ id: "tidy", versions: [repository.publish("1.0.0", misfit)] }));
    await refresh();
    await refusal(await download("tidy", "1.0.0"), 400, "VALIDATION_ERROR");
  });

  it("loses a download with its process, and the core goes on", async () => {
    // On Windows the search also finds the command line of whoever looks for the argument.
    const others = await processesWith(FETCHER);
    const fetchers = async () => (await processesWith(FETCHER)).filter((id) => !others.includes(id));
    const sent = Promise.withResolvers<void>();
    repository.answer("/slow", (_, response) => {
      response.writeHead(200, { "content-length": good.length });
      response.write(good.subarray(0, 10), () => sent.resolve());
    });
    const downloading = refused({ url: repository.link("/slow") }, 500, "IO_ERROR");
    await sent.promise;
    const [fetcher] = await until(fetchers, (found) => found.length === 1);
    await killAndWait(fetcher ?? 0);
    expect((await downloading).details).toEqual({ problem: "interrupted" });
    expect((await core().request("/health")).status).toBe(200);
    // No process outlives its request.
    await until(fetchers, (found) => found.length === 0);
    repository.serve("/slow", good);
    expect((await stage("tidy", "1.0.0")).plugin.id).toBe("tidy");
  });
});
