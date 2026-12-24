// Probe fixture: run under --permission and report which capabilities are denied.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { sendLast } from "./parent-link.mjs";

const [allowedDir, forbiddenDir] = process.argv.slice(2);
const describe = (error) => (error && error.code === "ERR_ACCESS_DENIED" ? "denied" : `error:${error?.code}`);
const attempt = (fn) => {
  try {
    fn();
    return "allowed";
  } catch (error) {
    return describe(error);
  }
};
const network = async () => {
  try {
    const net = await import("node:net");
    return await new Promise((resolve) => {
      const socket = net.connect(9, "127.0.0.1");
      socket.on("error", (error) => resolve(error.code === "ERR_ACCESS_DENIED" ? "denied" : "allowed"));
      socket.on("connect", () => {
        socket.destroy();
        resolve("allowed");
      });
    });
  } catch (error) {
    return describe(error);
  }
};

const report = {
  readAllowed: attempt(() => readFileSync(`${allowedDir}/input.txt`, "utf8")),
  readForbidden: attempt(() => readFileSync(`${forbiddenDir}/secret.txt`, "utf8")),
  writeAllowed: attempt(() => writeFileSync(`${allowedDir}/output.txt`, "x")),
  writeForbidden: attempt(() => writeFileSync(`${forbiddenDir}/output.txt`, "x")),
  network: await network(),
  childProcess: attempt(() => spawnSync(process.execPath, ["--version"])),
  worker: attempt(() => new Worker("1", { eval: true }).terminate()),
  permissionApi: process.permission ? String(process.permission.has("fs.write", forbiddenDir)) : "missing",
};
sendLast(report);
