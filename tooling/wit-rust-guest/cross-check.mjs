// Local cross-check (ADR-0023): the model the Node-only generator reads from the WIT equals what
// the reference parser (`wasm-tools component wit --json`, Rust) reads. Not run in CI (it has no `wasm-tools`).
// Usage: wasm-tools component wit --json packages/contracts/wit | node tooling/wit-rust-guest/cross-check.mjs
import { readFileSync } from "node:fs";
import { loadModel } from "../wit-codegen/src/generate.ts";
import { readWitSources } from "../wit-codegen/src/repository.ts";

const reference = JSON.parse(readFileSync(0, "utf8"));
const model = loadModel(await readWitSources());

function referenceType(ref) {
  if (typeof ref === "string") return ref;
  const type = reference.types[ref];
  if (type.name !== null) return type.name;
  const [kind, value] = Object.entries(type.kind)[0];
  if (kind === "list" || kind === "option") return `${kind}<${referenceType(value)}>`;
  if (kind === "result")
    return `result<${value.ok === null ? "_" : referenceType(value.ok)}, ${referenceType(value.err)}>`;
  return `?${kind}`;
}

function ownType(ref) {
  switch (ref.kind) {
    case "primitive":
      return ref.name;
    case "named":
      return ref.name;
    case "list":
      return `list<${ownType(ref.element)}>`;
    case "option":
      return `option<${ownType(ref.inner)}>`;
  }
}

/** `func.kind` is "freestanding" or "async-freestanding". */
const asynchronous = (func) => (func.kind === "async-freestanding" ? "async " : "");

const lines = { reference: [], own: [] };
for (const iface of reference.interfaces) {
  for (const func of Object.values(iface.functions)) {
    const params = func.params.map((p) => `${p.name}: ${referenceType(p.type)}`).join(", ");
    const result =
      func.result === null || func.result === undefined ? "" : ` -> ${referenceType(func.result)}`;
    lines.reference.push(`${asynchronous(func)}${iface.name}.${func.name}(${params})${result}`);
  }
}
for (const type of reference.types) {
  if (type.name === null || type.owner === null || "type" in type.kind) continue;
  const [kind, value] = Object.entries(type.kind)[0];
  const body =
    kind === "record"
      ? value.fields.map((f) => `${f.name}: ${referenceType(f.type)}`)
      : value.cases.map((c) =>
          c.type === null || c.type === undefined ? c.name : `${c.name}(${referenceType(c.type)})`,
        );
  lines.reference.push(`${kind} ${type.name} { ${body.join(", ")} }`);
}
for (const iface of model.interfaces) {
  for (const func of iface.funcs) {
    // wit-codegen refuses a WIT where it is otherwise.
    const waits = iface.role === "export" || func.result !== null;
    const params = func.params.map((p) => `${p.name}: ${ownType(p.type)}`).join(", ");
    const result =
      func.result === null
        ? ""
        : ` -> result<${func.result.ok === null ? "_" : ownType(func.result.ok)}, plugin-error>`;
    lines.own.push(`${waits ? "async " : ""}${iface.name}.${func.name}(${params})${result}`);
  }
}
for (const type of model.types) {
  const body = type.body;
  if (body.kind === "alias" || body.kind === "json") continue;
  const items =
    body.kind === "record"
      ? body.fields.map((f) => `${f.name}: ${ownType(f.type)}`)
      : body.cases.map((c) => (c.type === null ? c.name : `${c.name}(${ownType(c.type)})`));
  lines.own.push(`${body.kind} ${type.name} { ${items.join(", ")} }`);
}
const reference_ = new Set(lines.reference);
const own = new Set(lines.own);
const missing = [...reference_].filter((line) => !own.has(line));
const extra = [...own].filter((line) => !reference_.has(line));
if (missing.length > 0 || extra.length > 0) {
  console.error(`Only in wasm-tools:\n${missing.join("\n")}\nOnly in wit-codegen:\n${extra.join("\n")}`);
  process.exit(1);
}
console.log(`wit-codegen and wasm-tools agree on ${own.size} functions and types.`);
