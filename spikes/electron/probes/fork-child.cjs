// Child side of fork-permission.mjs: reports what runtime it is and whether the permission model
// holds, and echoes fd 4 to fd 5 (fdash's binary stream pipes).
const fs = require("node:fs");
let denied;
try {
  fs.readFileSync("/etc/hostname");
  denied = false;
} catch (error) {
  denied = error.code;
}
const input = fs.createReadStream(null, { fd: 4 });
const output = fs.createWriteStream(null, { fd: 5 });
let data = "";
input.on("data", (c) => (data += c));
input.on("end", () => {
  output.write(data);
  process.send({
    electron: process.versions.electron ?? null,
    node: process.versions.node,
    runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null,
    permission:
      typeof process.permission?.has === "function"
        ? process.permission.has("fs.read", "/etc")
        : "no permission model",
    readEtcHostname: denied === false ? "allowed" : `denied (${denied})`,
    rssMb: Math.round(process.memoryUsage().rss / 1048576),
  });
});
