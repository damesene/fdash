import { pathToFileURL } from "node:url";
import type { PluginModule } from "@fdash-app/contracts";
import { javascriptFolder } from "../plugins.mjs";

/** The JavaScript form of a plugin as `build-javascript.mjs` builds it: only the build puts the codecs in. */
export async function javascriptPlugin(id: string): Promise<PluginModule> {
  const entry = pathToFileURL(`${javascriptFolder(id)}/dist/server.js`).href;
  return ((await import(entry)) as { default: PluginModule }).default;
}
