import { describe, expect, it } from "vitest";
import { FetchHttpClient } from "./fetch-http-client.ts";

/** A `fetch` that never touches the network: it records the call and answers as scripted. */
function fakeFetch(answer: (init: RequestInit) => Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
      init: init ?? {},
    });
    return answer(init ?? {});
  }) as typeof fetch;
  return { impl, calls };
}

const request = (signal: AbortSignal, timeoutMs = 1_000) => ({
  method: "POST",
  url: "https://movies.example/search",
  headers: [{ name: "accept", value: "application/json" }],
  body: '{"q":"Alien"}',
  timeoutMs,
  signal,
});

async function text(body: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

describe("FetchHttpClient", () => {
  it("sends the request without following redirects and answers status, headers and body", async () => {
    const fake = fakeFetch(
      async () => new Response('{"year":1979}', { status: 200, headers: { "x-a": "1" } }),
    );
    const answer = await new FetchHttpClient(fake.impl).fetch(request(new AbortController().signal));
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.value.status).toBe(200);
    expect(answer.value.headers).toContainEqual({ name: "x-a", value: "1" });
    expect(await text(answer.value.body)).toBe('{"year":1979}');
    expect(fake.calls[0]?.init).toMatchObject({
      method: "POST",
      headers: [["accept", "application/json"]],
      body: '{"q":"Alien"}',
      redirect: "manual",
    });
  });

  it("fails as IO_ERROR when the request times out and as CANCELLED when the job is cancelled", async () => {
    const hanging = fakeFetch(
      (init) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }),
        ),
    );
    const client = new FetchHttpClient(hanging.impl);
    const timedOut = await client.fetch(request(new AbortController().signal, 10));
    expect(!timedOut.ok && timedOut.error.code).toBe("IO_ERROR");
    const job = new AbortController();
    const cancelled = client.fetch(request(job.signal));
    job.abort();
    const outcome = await cancelled;
    expect(!outcome.ok && outcome.error.code).toBe("CANCELLED");
    const already = await client.fetch(request(job.signal));
    expect(!already.ok && already.error.code).toBe("CANCELLED");
  });
});
