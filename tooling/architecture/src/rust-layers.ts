/**
 * The layers inside a module of the core (ADR-0056), which are folders and so no matter of the compiler: `rules/` without
 * I/O, `wire.rs`, `api/`, `io/` and `worker/`. What a layer names is read from the source as text: every `fdash_*` crate
 * and other crate, every `crate::<layer>`, and every chain of `super::` that leads out of the layer. `lib.rs` wires them
 * and is free, as are tests.
 */

interface LayerRule {
  /** The other layers it may name. */
  readonly layers: readonly Layer[];
  /** The crates of the workspace it may name, without `fdash_`. */
  readonly crates: readonly string[];
  /** The other crates it may name. `undefined`: all that the manifest has. */
  readonly others?: readonly string[];
}

export type Layer = "rules" | "wire" | "api" | "io" | "worker";

export const LAYERS: Readonly<Record<Layer, LayerRule>> = {
  rules: {
    layers: [],
    crates: ["application", "domain", "json"],
    others: ["async_trait", "bytes", "futures_util", "tokio::sync"],
  },
  wire: {
    layers: ["rules"],
    crates: ["application", "contracts", "core_api", "domain", "json"],
    others: ["futures_util"],
  },
  api: {
    layers: ["rules", "wire"],
    crates: ["application", "contracts", "core_api", "domain", "json"],
    others: ["bytes", "futures_util"],
  },
  io: {
    layers: ["rules", "wire"],
    crates: ["adapters", "application", "contracts", "core_api", "domain", "json", "os"],
  },
  worker: {
    layers: ["rules", "wire", "io"],
    crates: ["adapters", "application", "contracts", "core_api", "domain", "json", "os"],
  },
};
/** The parts of the standard library that reach outside, which `rules/` leaves to ports. */
const OUTSIDE = ["env", "fs", "net", "process", "thread"];

const isLayer = (name: string): name is Layer => Object.hasOwn(LAYERS, name);

/** The layer of a source file of a module; `path` is relative to its `src/`. */
export function layerOf(path: string): Layer | "free" | undefined {
  if (path === "lib.rs" || path.startsWith("tests/")) return "free";
  const first = path.split("/")[0]?.replace(/\.rs$/, "") ?? "";
  return isLayer(first) ? first : undefined;
}

/** Without comments, texts and `#[cfg(test)]` modules (rustfmt's layout). */
function codeOf(source: string): string {
  return source
    .replace(/^#\[cfg\(test\)\]\nmod \w+ \{\n[\s\S]*?^\}$/gm, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

/** The names that follow a path: one, or the first of each entry of a group `{a::{b, c}, d}`. */
function namesAfter(code: string, start: number): string[] {
  if (code[start] !== "{") return /^\w+/.exec(code.slice(start))?.slice(0, 1) ?? [];
  const names: string[] = [];
  let depth = 0;
  let entry = "";
  for (const sign of code.slice(start)) {
    if (depth === 1 && (sign === "," || sign === "}")) {
      names.push(...(/\w+/.exec(entry)?.slice(0, 1) ?? []));
      entry = "";
    } else if (depth >= 1) entry += sign;
    if (sign === "{") depth += 1;
    if (sign === "}") depth -= 1;
    if (depth === 0) break;
  }
  return names;
}

/** The modules at the root of the crate that a file names. */
function namedAtRoot(path: string, code: string): string[] {
  const parts = path.replace(/(?:\/mod)?\.rs$/, "").split("/");
  return [...code.matchAll(/\bcrate::|(?<!::)\b(?:super::)+/g)].flatMap((match) => {
    const [chain] = match;
    if (chain !== "crate::" && chain.length / "super::".length < parts.length) return [];
    return namesAfter(code, match.index + chain.length);
  });
}

/** What a source file of a module names although its layer must not; `path` is relative to `src/`. */
export function layerViolations(path: string, source: string): string[] {
  const layer = layerOf(path);
  if (layer === "free") return [];
  if (layer === undefined) return [`${path}: belongs to no layer (${Object.keys(LAYERS).join(", ")})`];
  const { layers, crates, others } = LAYERS[layer];
  const code = codeOf(source);
  const roots = new Set(namedAtRoot(path, code));
  const used = new Set([...code.matchAll(/\bfdash_(\w+)/g)].map(([, name = ""]) => name));
  const found = [
    ...[...roots].filter((name) => name !== layer && !layers.some((other) => other === name)),
    ...[...used].filter((name) => !crates.includes(name)).map((name) => `fdash_${name}`),
  ];
  if (others !== undefined) {
    const other = [
      ...code.matchAll(/^\s*(?:pub(?:\([^)]*\))? )?use (?!crate|self|super|std|core|fdash_)(\w+)/gm),
    ];
    const inline = [
      ...code.matchAll(
        /(?<![\w:])(?!(?:crate|self|super|std|core|str|char)\b|fdash_)([a-z][a-z_]*)::(?=[a-z])/g,
      ),
    ];
    const names = new Set([...other, ...inline].map(([, name = ""]) => name));
    const allowed = others.map((name) => name.split("::")[0]);
    const local = new Set(
      [...code.matchAll(/\bmod (\w+)|\buse [\w:]+::(\w+)/g)].flatMap(([, a, b]) => [a, b]),
    );
    found.push(...[...names].filter((name) => !allowed.includes(name) && !local.has(name)));
    for (const [crate, part] of others.map((name) => name.split("::"))) {
      if (crate === undefined || part === undefined || !names.has(crate)) continue;
      const parts = [...code.matchAll(new RegExp(`\\b${crate}::`, "g"))].flatMap((match) =>
        namesAfter(code, match.index + match[0].length),
      );
      found.push(...parts.filter((name) => name !== part).map((name) => `${crate}::${name}`));
    }
  }
  if (layer === "rules") {
    const parts = [...code.matchAll(/\bstd::/g)].flatMap((match) => namesAfter(code, match.index + 5));
    found.push(...parts.filter((name) => OUTSIDE.includes(name)).map((name) => `std::${name}`));
  }
  if (layer === "worker" && /\bfdash_adapters::(server\b|\{[^}]*\bserver\b)/.test(code)) {
    found.push("fdash_adapters::server (only the server process writes state)");
  }
  return [...new Set(found)].map((name) => `${path}: ${layer} names ${name}`);
}
