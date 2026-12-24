import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { reportOf, runCommand } from "../harness/plugins.ts";
import { inMedia, jobIn } from "../harness/requests.ts";

/** The requests that arrived, byte by byte: whatever a server would make of them is not asked. */
const arrived: string[] = [];
const server = createServer((connection) => {
  let text = "";
  connection.on("error", () => undefined);
  connection.setEncoding("latin1").on("data", (part: string) => {
    text += part;
    const [head = "", ...body] = text.split("\r\n\r\n");
    const length = Number(/^content-length: *(\d+)$/im.exec(head)?.[1] ?? 0);
    if (body.length === 0 || body.join("\r\n\r\n").length < length) return;
    arrived.push(text);
    connection.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok");
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

type Headers = readonly (readonly [name: string, value: string])[];

describe("a plugin's HTTP request", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true, network: [host] });
  beforeEach(() => void arrived.splice(0));
  afterAll(() => void server.close());

  /** What the plugin got for each request: the status or the code of the error. */
  const fetchAll = async (url: string, headers: readonly Headers[], body?: string) => {
    const requests = headers.map((list) => ({
      method: body === undefined ? "GET" : "POST",
      url,
      headers: list.map(([name, value]) => ({ name, value })),
      ...(body === undefined ? {} : { body: { tag: "text", val: body } }),
      // A length that is wrong keeps Node's `fetch` waiting.
      timeoutMs: 1000,
    }));
    await writeFile(join(core().media, "requests.json"), JSON.stringify(requests));
    const { job } = await runCommand(core(), "task", "tasks.start-fetch", [inMedia("requests.json")]);
    const done = await jobIn(core(), job.id, "succeeded", "failed");
    expect(done.status, JSON.stringify(done.error)).toBe("succeeded");
    return (await reportOf(core(), job.id)).rows.map(({ answer }) => answer);
  };
  /** The values of a header in a request that arrived. */
  const sent = (name: string, request = arrived[0] ?? "") => {
    const lines = request.split("\r\n\r\n")[0]?.split("\r\n").slice(1) ?? [];
    const headers = lines.map((line) => /^([^:]+): ?(.*)$/.exec(line));
    return headers.filter((it) => it?.[1]?.toLowerCase() === name).map((it) => it?.[2]);
  };

  it("goes to the site of its URL, whatever host it names", async () => {
    const hosts: Headers[] = [
      [["Host", "other.example"]],
      [
        ["hOsT", "a.example"],
        ["HOST", "b.example"],
      ],
    ];
    expect(await fetchAll(`http://${host}/`, hosts)).toEqual(["200", "200"]);
    expect(arrived.map((request) => sent("host", request))).toEqual([[host], [host]]);
    expect(await fetchAll("http://other.example/", [[["Host", host]]])).toEqual(["permissionDenied"]);
  });

  it("is refused with a header that would change where it ends", async () => {
    const lengths = ["3", "9", "x", "", "+5", "5, 5"];
    const refused: Headers[] = [
      [["Transfer-Encoding", "chunked"]],
      [["transfer-encoding", ""]],
      [["Keep-Alive", "timeout=5"]],
      [["UPGRADE", "websocket"]],
      [["Expect", "100-continue"]],
      [["Connection", ""]],
      ...lengths.map((length): Headers => [["Content-Length", length]]),
    ];
    const answers = await fetchAll(`http://${host}/`, refused, "hello");
    expect(answers).toEqual(refused.map(() => "ioError"));
    // Node sends the head before it finds the body too long or too short; no whole request arrives.
    expect(arrived.filter((request) => !request.endsWith("hello"))).toEqual([]);
  });

  it("carries the right length and the headers that are only told on", async () => {
    const lists: Headers[] = [
      [["Content-Length", "05"]],
      [
        ["Connection", "x, Close"],
        ["Cookie", "a=1"],
        ["cookie", "b=2"],
        ["X-A", "1"],
        ["x-a", "2"],
        ["TE", "trailers"],
        ["Trailer", "X"],
      ],
    ];
    expect(await fetchAll(`http://${host}/`, lists, "hello")).toEqual(["200", "200"]);
    const [first, second] = arrived;
    expect(sent("content-length", first)).toEqual(["5"]);
    const told = ["connection", "cookie", "x-a", "te", "trailer", "content-length"];
    expect(told.map((name) => sent(name, second))).toEqual(
      ["close", "a=1; b=2", "1, 2", "trailers", "X", "5"].map((value) => [value]),
    );
  });

  it("without a body needs no right length, and asks for a part as it is", async () => {
    const lists: Headers[] = [[["Content-Length", "3"]], [["Range", "bytes=0-1"]]];
    expect(await fetchAll(`http://${host}/`, lists)).toEqual(["200", "200"]);
    expect(sent("content-length", arrived[0])).toEqual([]);
    expect(sent("accept-encoding", arrived[1])).toEqual(["identity"]);
  });
});
