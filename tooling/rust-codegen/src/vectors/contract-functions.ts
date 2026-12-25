import * as contracts from "@fdash-app/contracts";
import type { GeneratedFile } from "../generate.ts";
import type { Registry } from "../registry.ts";
import { type Calls, callsFile, callsOf } from "./lines.ts";
import { frameCalls, frameChunks, workerProtocolCalls } from "./link-functions.ts";
import type { PatternTexts } from "./pattern-texts.ts";
import { Random } from "./random.ts";
import { ValueMaker } from "./values.ts";

/** What the functions of the contracts that the core calls answer. */
export function contractFunctionVectors(
  registry: Registry,
  patterns: PatternTexts,
  count: number,
): GeneratedFile {
  const many = <T>(name: string, make: (random: Random) => T): T[] => {
    const random = new Random(name);
    return Array.from({ length: count }, () => make(random));
  };
  const valuesOf = (key: string, noise: number) => {
    const node = registry.node(key);
    return many(key, (random) => new ValueMaker(registry, patterns, random, noise).make(node));
  };
  return callsFile("rust/vectors/contract-functions.jsonl", [
    callsOf("decodeQuery", many("query", queryText), (query) => contracts.decodeQuery(query)),
    callsOf("parseRevisionTag", REVISION_TAGS, contracts.parseRevisionTag),
    callsOf("checkWhen", many("when", whenText), checkedWhen),
    callsOf("networkAllows", many("network", networkCase), ([url, list]) =>
      contracts.networkAllows(url, list),
    ),
    callsOf("categoryWarnings", many("categories", categorySources), (plugins) =>
      contracts.resolveCommandCategories(plugins).warnings.map(contracts.categoryWarningText),
    ),
    callsOf(
      "pluginHostArgs",
      [["acme.zip", "C:\\Plugins\\a b", "dist/server.js"]] as const,
      ([pluginId, location, entry]) => contracts.pluginHostArgs({ pluginId, location, entry }),
    ),
    callsOf("newerManifestVersion", MANIFEST_VERSIONS, contracts.newerManifestVersion),
    callsOf("renamedManifestField", MANIFEST_FIELDS, contracts.renamedManifestField),
    manifests(valuesOf("PluginManifestSchema", 0.02)),
    ...runtimePaths(valuesOf("VfsPathSchema", 0)),
    ...workerProtocolCalls(),
    userData(valuesOf),
    ...frameCalls(many("frames", frameChunks)),
  ]);
}

const QUERY_PARTS = [
  "path",
  "a",
  "=",
  "=",
  "&",
  "&",
  "+",
  "%20",
  "%C3%A9",
  "%FF",
  "%25FF",
  "%",
  "%2",
  "%zz",
  "é",
  "%F0%9F%98%80",
  "%ED%A0%80",
  "x",
  "%3D",
];
const queryText = (random: Random) => random.text(random.below(9), QUERY_PARTS);

const REVISION_TAGS = [
  '"7"',
  '"0"',
  '"07"',
  '"',
  '""',
  "7",
  ' "12" ',
  'W/"7"',
  '"7", "8"',
  '"-1"',
  '"1.0"',
  '"9007199254740991"',
  '"12345678901234567"',
  '"a"',
  "*",
  "",
];

const WHEN_PARTS = [
  "selectionCount",
  "allFiles",
  "unknownKey",
  "other_1",
  "inFolder",
  "true",
  "false",
  "in",
  "in ['.zip', \"a\"]",
  "[1, 2]",
  "[]",
  "[",
  "]",
  "(",
  ")",
  "!",
  "&&",
  "||",
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  ",",
  "'it\\'s'",
  "'open",
  '"a\\n"',
  "0",
  "-1.5",
  "01",
  "1e5",
  "-",
  "3.",
  "é",
  "😀",
  "=",
  "&",
  " ",
  "'😀' 😀",
];
const whenText = (random: Random) => {
  if (random.chance(0.05)) return `${random.pick(["!", "("]).repeat(28 + random.below(8))}inMount`;
  if (random.chance(0.01)) return "a".repeat(1000 + random.below(3));
  // Clauses with operators between the operands are more often right.
  const clause = () =>
    `${random.pick(WHEN_PARTS.slice(0, 7))} ${random.pick(["==", "<", "&&", "||", "in [1] &&"])} ${random.pick(["1", "'x'", "allFiles", "(inFolder || later)"])}`;
  return random.chance(0.4)
    ? Array.from({ length: 1 + random.below(3) }, clause).join(" && ")
    : Array.from({ length: 1 + random.below(6) }, () => random.pick(WHEN_PARTS)).join(random.pick(["", " "]));
};

function checkedWhen(source: string): unknown {
  const checked = contracts.checkWhen(source);
  return checked.ok ? checked.unknownKeys : contracts.formatWhenError(source, checked.error).toWellFormed();
}

const HOSTS = [
  "example.com",
  "api.example.com",
  "EXAMPLE.com",
  "badexample.com",
  "127.0.0.1",
  "127.1",
  "[::1]",
  "é.com",
  "localhost",
  "example.com.",
];
const networkCase = (random: Random): readonly [string, string[]] => [
  random.pick([
    "http://",
    "https://",
    "https://",
    "ftp://",
    "https://user@",
    "https://:pw@",
    "https://@",
    "//",
    "",
  ]) +
    random.pick(HOSTS) +
    random.pick(["", "", ":80", ":443", ":8443", ":99999", ":"]) +
    random.pick(["", "/a?b=example.com"]),
  Array.from({ length: random.below(6) }, () =>
    random.pick([
      "example.com",
      "*.example.com",
      "example.com:8443",
      "127.0.0.1",
      "localhost:80",
      "*.example.com:0443",
      "xn--9ca.com",
      "*.com",
    ]),
  ),
];

const categorySources = (random: Random) =>
  Array.from({ length: random.below(5) }, () => {
    const some = () =>
      Array.from({ length: random.below(4) }, () =>
        random.pick(["archive", "checksum", "my-tools", "photos", "a"]),
      );
    return {
      pluginId: random.pick(["acme.zip", "acme.tools", "b.b", "z.z"]),
      declared: some().map((id) => ({ id })),
      used: some(),
    };
  });

const MANIFEST_VERSIONS = [
  null,
  1,
  [],
  {},
  ...[1, 2, 1.5, 0, "2", null, 99].map((manifestVersion) => ({ manifestVersion })),
];

const MANIFEST_FIELDS = [null, "sdk", [], {}, { sdk: "^0.6.0" }, { sdk: null, api: "*" }, { api: "^0.6.0" }];

function manifests(values: readonly unknown[]): Calls {
  const inputs = values.map((value, index) =>
    index % 3 === 0 && typeof value === "object" ? { ...value, "x-acme": { any: 1 }, x: index % 2 } : value,
  );
  return callsOf("parsePluginManifest", inputs, (raw) => {
    const result = contracts.parsePluginManifest(raw);
    return result.success
      ? result.data
      : result.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`.toWellFormed());
  });
}

function runtimePaths(values: readonly unknown[]): Calls[] {
  const paths = values
    .map((value) => contracts.VfsPathSchema.safeParse(value))
    .flatMap(({ data }) => (data === undefined ? [] : [data]));
  return [
    callsOf("toRuntimePath", paths, contracts.toRuntimePath),
    callsOf("fromRuntimePath", paths.map(contracts.toRuntimePath), contracts.fromRuntimePath),
  ];
}

function userData(valuesOf: (key: string, noise: number) => unknown[]): Calls {
  const values = {
    bookmarks: "data.BookmarksDataValue",
    "folder-download": "data.FolderDownloadDataValue",
    "tab-sets": "TabSetSchema",
  };
  const inputs = Object.entries(values).flatMap(([key, schema]) =>
    valuesOf(schema, 0.03).map((value) => [key, value] as const),
  );
  return callsOf("checkUserDataValue", inputs, ([key, value]) => {
    const definition = contracts.findUserData(contracts.USER_DATA_DEFINITIONS, key);
    if (definition === undefined) throw new Error(`No user data ${key}`);
    const checked = contracts.checkUserDataValue(definition, value, 300);
    return checked.ok ? { value: checked.value } : checked.problem.toWellFormed();
  });
}
