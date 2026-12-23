// Memory of a process tree from /proc (Linux): RSS and PSS (proportional set size, which splits
// shared pages between the processes sharing them, so a tree's PSS sum is not double counted).
import { readdir, readFile } from "node:fs/promises";

async function read(path) {
  return readFile(path, "utf8").catch(() => "");
}

function field(text, name) {
  const match = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(text);
  return match ? Number(match[1]) : 0;
}

/** Every process below `rootPid` (itself included) with its command name, RSS and PSS in MiB. */
export async function processTree(rootPid, { exclude = [] } = {}) {
  const parents = new Map();
  for (const name of await readdir("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    const stat = await read(`/proc/${name}/stat`);
    const close = stat.lastIndexOf(")");
    if (close < 0) continue;
    const ppid = Number(stat.slice(close + 2).split(" ")[1]);
    parents.set(Number(name), ppid);
  }
  const inTree = (pid) => {
    for (let p = pid; p > 1; p = parents.get(p) ?? 0) if (p === rootPid) return true;
    return false;
  };
  const processes = [];
  for (const pid of parents.keys()) {
    if (!inTree(pid) || exclude.includes(pid)) continue;
    const rollup = await read(`/proc/${pid}/smaps_rollup`);
    // Chromium rewrites its argv into one space-separated string, Node keeps NUL separators.
    const cmdline = (await read(`/proc/${pid}/cmdline`)).replaceAll("\0", " ");
    const type = /--type=([\w-]+)/.exec(cmdline)?.[1];
    const script = /\S+\.(?:m?js|cjs)\b/.exec(cmdline)?.[0];
    const utility = /--utility-sub-type=([\w.-]+)/.exec(cmdline)?.[1];
    processes.push({
      pid,
      kind: type
        ? utility
          ? `${type}:${utility}`
          : type
        : script
          ? script.split("/").slice(-3).join("/")
          : cmdline.split(" ")[0].split("/").at(-1),
      rssMb: Math.round(field(rollup, "Rss") / 1024),
      pssMb: Math.round(field(rollup, "Pss") / 1024),
    });
  }
  const sum = (key) => processes.reduce((total, p) => total + p[key], 0);
  return { processes, totalRssMb: sum("rssMb"), totalPssMb: sum("pssMb") };
}
