// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import type { ComponentFunction, ComponentTypeBody } from "./plugin-runtime-component-types.ts";

/** Records, enums and variants of the host interfaces. */
export const HOST_COMPONENT_TYPES: Readonly<Record<string, ComponentTypeBody>> = {
  LogLevel: { enum: { debug: "debug", info: "info", warn: "warn", error: "error" } },
  KvScope: { enum: { global: "global", user: "user" } },
  OutputDecision: { enum: { write: "write", skip: "skip" } },
  ProgressPhase: { enum: { scanning: "scanning", working: "working" } },
  ProgressUpdate: {
    record: [
      ["phase", { option: { ref: "ProgressPhase" } }],
      ["itemsDone", { option: "bigint" }],
      ["itemsTotal", { option: "bigint" }],
      ["bytesDone", { option: "bigint" }],
      ["bytesTotal", { option: "bigint" }],
      ["current", { option: "string" }],
    ],
  },
  Choice: {
    record: [
      ["id", "string"],
      ["label", "string"],
    ],
  },
  Question: {
    record: [
      ["title", "string"],
      ["message", "string"],
      ["choices", { list: { ref: "Choice" } }],
      ["defaultChoice", { option: "string" }],
      ["form", { option: "json" }],
    ],
  },
  Answer: {
    record: [
      ["choice", "string"],
      ["formValues", { option: "json" }],
    ],
  },
  HttpHeader: {
    record: [
      ["name", "string"],
      ["value", "string"],
    ],
  },
  HttpBody: {
    variant: [
      ["text", "text", "string"],
      ["stream", "stream", "int"],
    ],
  },
  HttpRequest: {
    record: [
      ["method", "string"],
      ["url", "string"],
      ["headers", { list: { ref: "HttpHeader" } }],
      ["body", { option: { ref: "HttpBody" } }],
      ["timeoutMs", { option: "int" }],
    ],
  },
  HttpResponse: {
    record: [
      ["status", "int"],
      ["headers", { list: { ref: "HttpHeader" } }],
      ["body", "int"],
    ],
  },
};

/** Functions of the host interfaces, which a component imports (`@local` ones included). */
export const COMPONENT_IMPORTS: readonly ComponentFunction[] = [
  {
    method: "log.write",
    interface: "log",
    wit: "write",
    func: "write",
    params: [{ ref: "LogLevel" }, "string", { option: "json" }],
    result: null,
  },
  {
    method: "kv.get",
    interface: "kv",
    wit: "get",
    func: "get",
    params: ["int", { ref: "KvScope" }, "string"],
    result: { ok: { option: "json" } },
  },
  {
    method: "kv.set",
    interface: "kv",
    wit: "set",
    func: "set",
    params: ["int", { ref: "KvScope" }, "string", "json"],
    result: { ok: null },
  },
  {
    method: "kv.delete",
    interface: "kv",
    wit: "delete",
    func: "delete",
    params: ["int", { ref: "KvScope" }, "string"],
    result: { ok: null },
  },
  {
    method: "kv.list",
    interface: "kv",
    wit: "list",
    func: "list",
    params: ["int", { ref: "KvScope" }, { option: "string" }],
    result: { ok: { list: "string" } },
  },
  {
    method: "settings.get",
    interface: "settings",
    wit: "get",
    func: "get",
    params: ["int"],
    result: { ok: "json" },
  },
  {
    method: "source.read",
    interface: "source",
    wit: "read",
    func: "read",
    params: ["int", "int", "bigint", "bigint"],
    result: { ok: "int" },
  },
  {
    method: "files.stat",
    interface: "files",
    wit: "stat",
    func: "stat",
    params: ["int", { ref: "VfsPath" }],
    result: { ok: { ref: "Entry" } },
  },
  {
    method: "files.listDir",
    interface: "files",
    wit: "list-dir",
    func: "listDir",
    params: ["int", { ref: "VfsPath" }, { option: "string" }],
    result: { ok: { ref: "Listing" } },
  },
  {
    method: "files.read",
    interface: "files",
    wit: "read",
    func: "read",
    params: ["int", { ref: "VfsPath" }, { option: "bigint" }, { option: "bigint" }],
    result: { ok: "int" },
  },
  {
    method: "outputs.mkdir",
    interface: "outputs",
    wit: "mkdir",
    func: "mkdir",
    params: ["int", { ref: "VfsPath" }],
    result: { ok: null },
  },
  {
    method: "outputs.begin",
    interface: "outputs",
    wit: "begin",
    func: "begin",
    params: ["int", { ref: "VfsPath" }, "int", { option: "bigint" }],
    result: { ok: { ref: "OutputDecision" } },
  },
  {
    method: "job.progress",
    interface: "job",
    wit: "progress",
    func: "progress",
    params: ["int", { ref: "ProgressUpdate" }],
    result: null,
  },
  {
    method: "job.ask",
    interface: "job",
    wit: "ask",
    func: "ask",
    params: ["int", { ref: "Question" }],
    result: { ok: { ref: "Answer" } },
  },
  {
    method: "http.fetch",
    interface: "http",
    wit: "fetch",
    func: "fetch",
    params: ["int", { ref: "HttpRequest" }],
    result: { ok: { ref: "HttpResponse" } },
  },
  {
    method: "bytes.open",
    interface: "bytes",
    wit: "open",
    func: "open",
    params: ["int"],
    result: { ok: "int" },
  },
  {
    method: "bytes.read",
    interface: "bytes",
    wit: "read",
    func: "read",
    params: ["int", "int"],
    result: { ok: "bytes" },
  },
  {
    method: "bytes.cancel",
    interface: "bytes",
    wit: "cancel",
    func: "cancel",
    params: ["int"],
    result: null,
  },
  {
    method: "bytes.write",
    interface: "bytes",
    wit: "write",
    func: "write",
    params: ["int", "bytes"],
    result: { ok: null },
  },
  {
    method: "bytes.finish",
    interface: "bytes",
    wit: "finish",
    func: "finish",
    params: ["int"],
    result: { ok: null },
  },
  {
    method: "bytes.abort",
    interface: "bytes",
    wit: "abort",
    func: "abort",
    params: ["int"],
    result: null,
  },
];
