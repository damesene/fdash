import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CompileAnswerSchema, type CompiledPluginSchema } from "@fdash-app/contracts";
import { claimedStreams } from "./claimed-streams.ts";
import { startServerProcess, temporaryFolder } from "./server-process.ts";

type CompileAnswer = ReturnType<typeof CompileAnswerSchema.parse>;
type CompiledPlugin = ReturnType<typeof CompiledPluginSchema.parse>;

const PLUGINS = fileURLToPath(new URL("../../../plugins/", import.meta.url));
const made = new Map<string, Promise<CompiledPlugin>>();

/** The component a plugin is built into, compiled and sealed as the core does it (ADR-0042), once per test file. */
export function compiledPlugin(id: string): Promise<CompiledPlugin> {
  const compiled = made.get(id) ?? compile(join(PLUGINS, id, "dist/server.wasm"));
  made.set(id, compiled);
  return compiled;
}

async function compile(component: string): Promise<CompiledPlugin> {
  const { link, ended } = startServerProcess(["--fdash-compile-plugin"]);
  const streams = claimedStreams(link);
  const answered = new Promise<CompileAnswer>((resolve, reject) => {
    link.onMessage((message) => resolve(CompileAnswerSchema.parse(message)));
    void ended.then(() => reject(new Error("The compiler ended without an answer")));
  });
  const stream = link.openStream();
  link.send({ type: "compile", stream: stream.id, background: false });
  await stream.write(readFileSync(component));
  await stream.end();
  const answer = await answered;
  if (answer.type === "failed") throw new Error(answer.reason);
  const pieces: Uint8Array[] = [];
  for await (const piece of await streams.take(answer.stream)) pieces.push(piece);
  link.close();

  const key = randomBytes(32);
  const machineCode = Buffer.concat(pieces);
  const file = join(temporaryFolder(), "plugin");
  writeFileSync(file, Buffer.concat([createHmac("sha256", key).update(machineCode).digest(), machineCode]));
  return { file, key: key.toString("hex") };
}
