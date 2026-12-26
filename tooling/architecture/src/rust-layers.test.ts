import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { repoPath } from "./repo-path.ts";
import { LAYERS, type Layer, layerOf, layerViolations } from "./rust-layers.ts";

const modules = fileURLToPath(new URL("../../../rust/modules/", import.meta.url));
const names = existsSync(modules) ? readdirSync(modules) : [];
const layers = Object.keys(LAYERS) as Layer[];
const CRATES = [
  ...["adapters", "application", "contracts", "core_api", "domain", "job_runtime", "json", "os", "server"],
  ...["wasm_host", "another_module"],
];
const fileOf = (layer: Layer) => (layer === "wire" ? "wire.rs" : `${layer}/a.rs`);

function sources(name: string): (readonly [string, string])[] {
  const root = join(modules, name, "src");
  return readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((file) => [repoPath(root, file), readFileSync(file, "utf8")] as const);
}

describe("the layers inside the modules of the core", () => {
  it.each(names)("are kept by %s", (name) => {
    expect(sources(name).flatMap(([path, source]) => layerViolations(path, source))).toEqual([]);
  });

  // The routes of the core have their probes in core-api; a module has them itself.
  it.each(names)("%s tests that its routes ask for access", (name) => {
    const files = sources(name);
    if (!files.some(([path]) => layerOf(path) === "api")) return;
    expect(
      files.some(([path, source]) => layerOf(path) === "free" && /\broute_problems\(/.test(source)),
    ).toBe(true);
  });

  const pairs = layers.flatMap((from) => layers.filter((to) => to !== from).map((to) => [from, to] as const));
  it.each(pairs)("%s names %s only where it may", (from, to) => {
    const expected = LAYERS[from].layers.includes(to) ? [] : [`${fileOf(from)}: ${from} names ${to}`];
    const up = from === "wire" ? "super::" : "super::super::";
    for (const use of [
      `use crate::${to}::A;`,
      `use crate::{${from}::{B, C}, ${to}::{A}};`,
      `fn a() { crate::${to}::a() }`,
      `use ${up}${to}::A;`,
      `use ${up}{${from}::B, ${to}};`,
      `pub(crate) use crate::${to}::A;`,
    ]) {
      expect(layerViolations(fileOf(from), use), use).toEqual(expected);
    }
  });

  const uses = layers.flatMap((layer) => CRATES.map((name) => [layer, name] as const));
  it.each(uses)("%s names fdash_%s only where it may", (layer, name) => {
    const allowed = LAYERS[layer].crates.includes(name);
    const expected = allowed ? [] : [`${fileOf(layer)}: ${layer} names fdash_${name}`];
    for (const use of [`use fdash_${name}::A;`, `fn a() -> fdash_${name}::A {}`]) {
      expect(layerViolations(fileOf(layer), use), use).toEqual(expected);
    }
  });

  it("finds a framework and I/O in the rules, and state files in a worker", () => {
    const violations = (path: string, source: string) =>
      layerViolations(path, source).map((violation) => violation.replace(/^.* names /, ""));
    for (const [use, name] of [
      ["use ureq::Agent;", "ureq"],
      ["fn a() { ureq::get() }", "ureq"],
      ["use tokio::time::sleep;", "tokio::time"],
      ["use tokio::{sync::Mutex, fs};", "tokio::fs"],
      ["use std::fs::File;", "std::fs"],
      ["use std::{collections::HashMap, net::TcpStream};", "std::net"],
      ["fn a() { std::process::id() }", "std::process"],
    ] as const) {
      expect(violations("rules/a.rs", use), use).toEqual([name]);
    }
    expect(violations("api/a.rs", "use ureq::Agent;")).toEqual(["ureq"]);
    expect(violations("rules/a.rs", "use tokio::sync::{Mutex, OnceCell};\nuse super::b::C;")).toEqual([]);
    expect(violations("io/a.rs", "use ureq::Agent;\nuse fdash_adapters::server::A;")).toEqual([]);
    expect(violations("worker/a.rs", "use fdash_adapters::server::A;")).toHaveLength(1);
    // Neither comments, texts nor tests count.
    const test = "#[cfg(test)]\nmod tests {\n    use crate::io::A;\n}\n";
    expect(violations("rules/a.rs", `// crate::io::A\nconst A: &str = "crate::io";\n${test}`)).toEqual([]);
  });

  it("knows the layer of every file", () => {
    expect(layerViolations("helpers.rs", "")).toHaveLength(1);
    expect(layerViolations("helpers/a.rs", "")).toHaveLength(1);
    expect(layerViolations("lib.rs", "use crate::{api, io};")).toEqual([]);
    expect(layerViolations("rules/deep/a.rs", "use super::super::B;")).toEqual([]);
    expect(layerViolations("rules/deep/a.rs", "use super::super::super::io::B;")).toHaveLength(1);
  });
});
