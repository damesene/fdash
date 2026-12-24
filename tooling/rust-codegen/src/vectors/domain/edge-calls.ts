import * as domain from "@fdash-app/domain";
import type { Calls } from "../lines.ts";
import { failure, jobIds } from "./job-maker.ts";
import { domainCalls, type Many } from "./plain.ts";

/**
 * Cases that chance rarely makes: every branch of the rules at its edges, found by the coverage of the
 * domain while the other vectors were made.
 */
const { VfsPath } = domain;

const LEADS = [0x7f, 0x80, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xec, 0xed, 0xee, 0xef];
const LONG_LEADS = [0xf0, 0xf1, 0xf3, 0xf4, 0xf5, 0xff];
const SECONDS = [0x61, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0];

/** Every first and second byte at the edges of UTF-8, with too few, enough and broken bytes after them. */
const byteSequences = () =>
  [...LEADS, ...LONG_LEADS].flatMap((lead) => [
    [lead],
    ...SECONDS.flatMap((second) => [
      [lead, second],
      [lead, second, 0x80],
      [lead, second, 0xbf, 0x80],
      [lead, second, 0x80, 0xbf, 0x61],
      [lead, second, 0x80, 0xc0],
    ]),
  ]);

/** Halves of characters and escaped bytes, which are no name, or one only when they are no UTF-8. */
const SURROGATES = [
  ...["\ud800", "\udbff", "\udc00", "\udc7f", "\udc80", "\udcff", "\udd00", "\udfff", "\ud800\ud800"],
  ...[
    "\udcc3\udca9",
    "\udcc3a\udca9",
    "\udce2\udc82\udcac",
    "\udcf0\udc9f\udc98\udc80",
    "\udced\udca0\udc80",
  ],
  ...[
    "\udcc3\u00e9",
    "\ud83d\ude00\udca9",
    "\ud800\udc80",
    "\ud800\udc80\udc80",
    "\udc80\ud800",
    "\udce2\udc82",
  ],
].flatMap((text) => [text, `a${text}`, `${text}a`, `${text}/`]);

const DEVICES = ["con", "PRN", "Aux", "nul", "com", "com0", "COM1", "com9", "com10", "com\u00b9", "com\u00b2"]
  .concat([
    "com\u00b3",
    "com\u2074",
    "lpt0",
    "LPT9",
    "lpt\u00b9",
    "lpt",
    "conin$",
    "CONOUT$",
    "conin",
    "clock$",
  ])
  .flatMap((name) => ["", ".", " ", ".txt", " .txt", "..a", ":", "x"].map((end) => `${name}${end}`));

const WINDOWS: domain.NameRules = { charset: "windows", requiresUtf8: true, maxLength: 255 };
const POSIX: domain.NameRules = { charset: "posix", requiresUtf8: false, maxLength: 255 };

const CHARACTERS = [
  ...Array.from({ length: 0xff }, (_, index) => String.fromCharCode(index + 1)),
  ...["\u2028", "\u3000", "\ufeff", "\uff0f", "\uff1a", "\udc80"],
];

/** Names at each length around the limit, in characters of one to four bytes and of two units. */
const LENGTHS = ["a", "é", "中", "😀"].flatMap((character) =>
  ([POSIX, WINDOWS] as const).flatMap((rules) =>
    [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((length) =>
      ["", ".b", ".txt", ". "].map(
        (end) => [`${character.repeat(length)}${end}`, { ...rules, maxLength: 8 }] as const,
      ),
    ),
  ),
);

export function nameEdges(many: Many): Calls[] {
  const rules = [
    ...DEVICES.map((name) => [name, WINDOWS] as const),
    ...CHARACTERS.flatMap((one) => [[`a${one}b`, WINDOWS] as const, [`a${one}`, WINDOWS] as const]),
    ...["/", "\\", ":", "\u0001", "a ", "a.", "\udcff"].map((name) => [`a${name}`, POSIX] as const),
    ...LENGTHS,
  ].filter(([name]) => domain.parseEntryName(name).ok);
  const job = domain.unwrap(domain.parseJobId("job-1"));
  return [
    domainCalls("entryNameFromBytes", byteSequences(), (bytes) =>
      domain.entryNameFromBytes(Uint8Array.from(bytes)),
    ),
    domainCalls("parseEntryName", SURROGATES, (text) => {
      const name = domain.parseEntryName(text);
      if (!name.ok) return name;
      return {
        name: name.value,
        bytes: domain.entryNameToBytes(name.value),
        escaped: domain.hasEscapedBytes(name.value),
        hidden: domain.isHiddenName(name.value),
        stem: domain.splitExtension(name.value).stem,
      };
    }),
    domainCalls("displayName", SURROGATES, domain.displayName),
    domainCalls("nameRules", rules, ([name, rule]) => ({
      problem: domain.nameProblem(name as domain.EntryName, rule) ?? null,
      safe: domain.safeName(name as domain.EntryName, rule),
      device: domain.isWindowsDeviceName(name),
    })),
    domainCalls("uploadTempFileName", ["", "a", "A-b_9"], domain.uploadTempFileName),
    domainCalls(
      "isUploadTempFileName",
      ["", "a", "a".repeat(64), "a".repeat(65), "a.b", "a\n", "é"].map((id) => `.fdash-upload-${id}`),
      domain.isUploadTempFileName,
    ),
    domainCalls(
      "isPartialFileOfPath",
      many("partial paths", (maker) => {
        const path = maker.path(1);
        const name = `.fdash-partial-${maker.random.pick(["job-1", "job-1-2", "job-2"])}-${maker.random.below(20)}`;
        return maker.random.chance(0.8) ? path.child(name as domain.EntryName) : path;
      }),
      (path) => domain.isPartialFileFor(path, job),
    ),
  ];
}

const levels = (count: number) => `/media/a.zip${"//x.y:/b.zip".repeat(count)}`;

const PATH_TEXTS = [
  ...[
    "",
    "/",
    "//",
    "media",
    "media/",
    "/media",
    "/media/",
    "/media//",
    "/media//a",
    "/media/a/",
    "/MEDIA/a",
  ],
  ...[
    "/media:",
    "/media:/",
    "/media:/a",
    "/media/.",
    "/media/..",
    "/media/a/../b",
    "/media/\u0000",
    "/media/%00",
  ],
  ...["/media/%2E", "/media/%2E%2E", "/media/a.zip//x.y", "/media/a.zip//x.y:", "/media/a.zip//x.y:/"],
  ...[
    "/media/a.zip//x.y:a",
    "/media/a.zip//:/a",
    "/media/a.zip//X:/a",
    "/media/a.zip//x:/a",
    "/media//x.y:/a",
  ],
  ...[
    "/media/a.zip//x.y://x.y:/a",
    "/media/a.zip//x.y:/b//z.w:/",
    "/media/a//x.y:/%zz",
    "/mé/a",
    "/media/é%FF",
  ],
  ...[
    "/media/%C3%A9",
    "/media/%C3",
    "/media/a%",
    "/media/a%2",
    "/media/%2f",
    "/media/%41",
    "/media/%7F",
    "/media/\u007f",
  ],
  ...[6, 7, 8, 9].flatMap((count) => [levels(count), `${levels(count)}/`, `${levels(count)}//x.y:/`]),
];

export function pathEdges(): Calls[] {
  return [
    domainCalls("parsedText", PATH_TEXTS, VfsPath.parseText),
    domainCalls(
      "mountRoot",
      [0, 1, 6, 7, 8].map((count) => ({
        source: domain.unwrap(VfsPath.parseText(levels(count))),
        providerId: domain.unwrap(domain.parseProviderId("x.y")),
      })),
      VfsPath.mountRoot,
    ),
  ];
}

/** Every status, asked for every other, with and without what the answer depends on. */
function transitions(): (readonly [domain.Job, domain.JobStatus, boolean])[] {
  const job = (status: domain.JobStatus, begun: boolean): domain.Job => ({
    id: jobIds.id,
    kind: "plan",
    status,
    ownerId: jobIds.ownerId,
    label: { kind: "text", text: "Copy" },
    progress: { ...domain.INITIAL_PROGRESS, waiting: true },
    createdAt: 500,
    attempt: 2,
    ...(begun ? { startedAt: 700 } : { notResumable: { reason: "The plugin is gone" } }),
  });
  return domain.JOB_STATUSES.flatMap((from) =>
    domain.JOB_STATUSES.flatMap((to) =>
      [true, false].flatMap((begun) =>
        [true, false].map((failed) => [job(from, begun), to, failed] as const),
      ),
    ),
  );
}

export function jobEdges(many: Many): Calls[] {
  const task: domain.JobTask = {
    pluginId: "acme",
    taskName: "scan",
    input: [1, null],
    pluginVersion: "1.0.0",
  };
  return [
    domainCalls("transitionJob", transitions(), ([value, to, failed]) =>
      domain.transitionJob(value, to, { now: 2_000, ...(failed ? { error: failure } : {}) }),
    ),
    domainCalls("retryConflictPolicy", domain.CONFLICT_POLICIES, domain.retryConflictPolicy),
    domainCalls(
      "draftLabel",
      many("draft labels", (maker) => [maker.random.pick(["copy", "cut"] as const), maker.paths(4)] as const),
      ([mode, sources]) => domain.draftLabel(mode, sources),
    ),
    domainCalls("createPluginTaskJob", [[task, { kind: "text", text: "Scan" }]] as const, ([own, label]) =>
      domain.createPluginTaskJob({ ...jobIds, task: own, label }),
    ),
  ];
}

export function transferEdges(many: Many): Calls[] {
  return [
    domainCalls(
      "downloadLabel",
      many("download labels", (maker) => ({
        pluginId: "acme",
        operationId: "pack",
        sources: maker.paths(4),
        fileName: maker.name(),
        mime: "application/zip",
      })),
      domain.downloadLabel,
    ),
  ];
}

/** Oldest first, two of them equal: each is compared with each. */
const VERSIONS = [
  ...[
    "0.0.0-0",
    "0.0.0",
    "0.0.3-1",
    "0.0.3",
    "0.0.4-0",
    "0.0.4",
    "0.2.3-alpha",
    "0.2.3",
    "0.2.10",
    "0.3.0-0",
  ],
  ...["0.3.0", "1.2.3-0", "1.2.3-2", "1.2.3-10", "1.2.3--", "1.2.3-A", "1.2.3-a", "1.2.3-a.0", "1.2.3-a.0.0"],
  ...[
    "1.2.3-a.a",
    "1.2.3-a-b",
    "1.2.3-b",
    "1.2.3",
    "1.2.3+build",
    "1.2.4",
    "1.3.0-0",
    "1.3.0",
    "1.10.0",
    "2.0.0-0",
  ],
  ...["2.0.0", "10.0.0", "999999999.0.0"],
];
const OPERATORS = ["", "=", "^", "~", ">", ">=", "<", "<="];
const BOUNDS = ["0.0.3", "0.2.3", "1.2.3-a", "1.2.3"];
const RANGES = [
  ...OPERATORS.flatMap((operator) => BOUNDS.map((bound) => `${operator}${bound}`)),
  ...[
    "^0.0.0",
    ">=0.2.3 <1.2.3",
    "<0.2.3 || >=2.0.0",
    "*",
    "||",
    "1.2.3 ||",
    "* || x",
    "> 1.2.3",
    ">=1.2",
    "=>1.2.3",
  ],
];

const TEXT_FIELDS: readonly domain.FormFieldSchema[] = [
  { type: "string", minLength: 1 },
  { type: "string", minLength: 2, maxLength: 2 },
  { type: "string", maxLength: 1 },
  { type: "string", enum: ["a", ""] },
];
const NUMBER_FIELDS: readonly domain.FormFieldSchema[] = [
  { type: "integer" },
  { type: "integer", minimum: 0.5, maximum: 2 },
  { type: "number", minimum: -0.5, maximum: 1e21 },
];
const LIST_FIELDS: readonly domain.FormFieldSchema[] = [
  { type: "array", items: { type: "string" } },
  { type: "array", items: { type: "string", enum: ["a"] } },
  { type: "boolean" },
];
const GIVEN: readonly (readonly [readonly domain.FormFieldSchema[], readonly unknown[]])[] = [
  [TEXT_FIELDS, ["", "a", "ab", "abc", "😀", "é", 1, null, ["a"]]],
  [NUMBER_FIELDS, [0, 0.4, 0.5, 1, 1.5, 2, 3, -0.5, -1, 1e21, 1e22, 5e-324, "1", null, true]],
  [LIST_FIELDS, [[], ["a"], ["a", "b"], ["b"], ["a", 1], [null], "a", null, true, false, 0, {}]],
];

export function pluginEdges(): Calls[] {
  const pairs = VERSIONS.flatMap((left) => VERSIONS.map((right) => [left, right] as const));
  const forms = GIVEN.flatMap(([fields, values]) =>
    fields.flatMap((field) =>
      values.flatMap((value) =>
        [true, false].map((partial) => {
          const schema: domain.FormSchema = { type: "object", properties: { f: field }, required: ["f"] };
          return [schema, { f: value }, partial] as const;
        }),
      ),
    ),
  );
  const text = { type: "string" } as const;
  const long: domain.FormSchema = {
    type: "object",
    properties: { text, list: { type: "array", items: text } },
  };
  const most = [
    { text: "é".repeat(65_536) },
    { text: "a".repeat(65_537) },
    { text: `${"a".repeat(65_535)}😀` },
    { list: ["a".repeat(65_537)] },
    { list: Array.from({ length: 1_000 }, () => "") },
    { list: Array.from({ length: 1_001 }, () => "") },
  ].map((value) => [long, value, false] as const);
  return [
    domainCalls("compareVersions", pairs, ([left, right]) => {
      const [a, b] = [domain.parseVersion(left), domain.parseVersion(right)];
      if (a === undefined || b === undefined) return [a !== undefined, b !== undefined];
      return Math.sign(domain.compareVersions(a, b));
    }),
    domainCalls(
      "satisfiesRange",
      RANGES.flatMap((range) => VERSIONS.map((version) => [version, range] as const)),
      ([version, range]) => ({
        valid: domain.isValidRange(range),
        satisfied: domain.satisfiesRange(version, range),
      }),
    ),
    domainCalls("checkFormValues", [...forms, ...most], ([schema, input, partial]) =>
      domain.checkFormValues(schema, input, { partial }),
    ),
    domainCalls(
      "hexBytes",
      Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0")),
      domain.hexBytes,
    ),
    domainCalls(
      "renditionBucketFor",
      [...domain.RENDITION_BUCKETS].flatMap((edge) => [edge - 1, edge - 0.5, edge, edge + 0.5, edge + 1]),
      (edge) => ({ bucket: domain.renditionBucketFor(edge), isBucket: domain.isRenditionBucket(edge) }),
    ),
  ];
}
