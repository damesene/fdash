// Creates the known folder tree the end-to-end suite browses, and clears stored user state, so
// every run starts the same. Run by the Playwright web server command before the server starts.
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [rootArg, configArg, workArg] = process.argv.slice(2);
if (rootArg === undefined || configArg === undefined || workArg === undefined) {
  throw new Error("usage: make-e2e-root.mjs <root folder> <config folder> <work folder>");
}
const root = resolve(rootArg);
const config = resolve(configArg);
rmSync(root, { recursive: true, force: true });
rmSync(config, { recursive: true, force: true });
mkdirSync(config, { recursive: true });
// The job flows fill the work root themselves.
rmSync(resolve(workArg), { recursive: true, force: true });
mkdirSync(resolve(workArg), { recursive: true });

const file = (path, content = "") => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), content);
};
file("Movies/Alien (1979).mkv", "0123456789");
file("Movies/Brazil (1985).mkv", "01234");
file("Movies/Casablanca (1942).mkv", "0");
mkdirSync(join(root, "Music"), { recursive: true });
file("Documents/notes.txt", "hello");
file("readme.txt", "fdash end-to-end fixture\n");
file("b2.txt", "two");
file("b10.txt", "ten");
file("colon: name.txt", "colon");
file(".hidden", "hidden");
writeFileSync(
  Buffer.concat([Buffer.from(`${root}/`), Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x74, 0x78, 0x74])]),
  "bytes",
);
symlinkSync("readme.txt", join(root, "link to readme"));
