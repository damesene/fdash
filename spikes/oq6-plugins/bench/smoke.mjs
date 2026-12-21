// Quick correctness run of every variant: equal answers from every build.
import { createHash } from "node:crypto";
import { VARIANTS } from "../host/load-plugin.mjs";
import { startHost } from "./client.mjs";
import { chunks, jpegHeader, makeEntries, pngHeader } from "./workload.mjs";

const entries = makeEntries(10_000);
const expected = createHash("sha256");
for await (const c of chunks(8 << 20)) expected.update(c);
const expectedHex = expected.digest("hex");
for (const v of VARIANTS) {
  const h = startHost(v);
  const ping = await h.call("ping", { n: 41 });
  const png = await h.call("imageInfo", { headerBase64: pngHeader().toString("base64") });
  const jpg = await h.call("imageInfo", { headerBase64: jpegHeader().toString("base64") });
  const plan = await h.call("plan", { entries });
  const digest = createHash("sha256").update(JSON.stringify(plan.ops)).digest("hex").slice(0, 12);
  const pj = await h.call("planJson", { entries: JSON.stringify(entries) });
  const digestJson = createHash("sha256")
    .update(JSON.stringify(JSON.parse(pj.ops)))
    .digest("hex")
    .slice(0, 12);
  const hash = await h.hashStream(chunks(8 << 20));
  console.log(
    v,
    ping,
    JSON.stringify(png),
    JSON.stringify(jpg),
    plan.ops.length,
    digest,
    digestJson,
    hash.hex === expectedHex,
  );
  await h.stop();
}
