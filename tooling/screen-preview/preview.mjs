// Shows the described screens that a file names with their sample data, and again after each save:
// `pnpm preview:screens <file.ts> [--port <port>]` (docs/plugins.md "Looking at a screen").
import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: "string", default: "4190" } },
});
const [given] = positionals;
if (given === undefined) throw new Error("Name the file with the screens: pnpm preview:screens <file.ts>");
// pnpm runs scripts in the repository; the file is meant from where the author stands.
const file = resolve(process.env.INIT_CWD ?? process.cwd(), given);
await stat(file);

const repository = fileURLToPath(new URL("../../", import.meta.url));
const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL("./", import.meta.url)),
  plugins: [react(), tailwindcss()],
  resolve: {
    conditions: ["@fdash-app/source", "module", "browser", "development"],
    // A plugin elsewhere on the disk gets the SDK of this repository, so that the drawing and the screen fit.
    alias: [
      { find: /^\.\/previews\.ts$/, replacement: file },
      {
        find: /^@fdash-app\/plugin-sdk\/(screen|server|testing)$/,
        replacement: `${repository}packages/plugin-sdk/src/$1.ts`,
      },
    ],
    dedupe: ["react", "react-dom"],
  },
  // Only this computer sees it, and it reads only fdash and the folder of the plugin.
  server: {
    host: "127.0.0.1",
    port: Number(values.port),
    fs: { allow: [repository, dirname(file)] },
  },
});
await server.listen();
server.printUrls();
