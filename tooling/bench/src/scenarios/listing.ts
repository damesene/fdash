import { type DirectoryListingDto, formatPathText, ListingItemSchema, routes } from "@fdash-app/contracts";
import { listingAnswer } from "../answers.ts";
import type { TimedResponse } from "../api-client.ts";
import { writeFolder } from "../fixtures.ts";
import { type BenchContext, diskPath, FIXTURES, type Scenario, vfsPath } from "../scenario.ts";

const listingQuery = (context: BenchContext, folder: string, extra: Record<string, string> = {}) => ({
  query: { path: formatPathText(vfsPath(context.roots.a, folder)), ...extra },
});

function expectCount(actual: number, expected: number, what: string): void {
  if (actual !== expected) throw new Error(`${what}: expected ${expected} entries, got ${actual}`);
}

const prepareSmall = (context: BenchContext) =>
  writeFolder(diskPath(context.roots.a, FIXTURES.listSmall), context.sizes.listSmall, 0, context.pattern);
const prepareLarge = (context: BenchContext) =>
  writeFolder(diskPath(context.roots.a, FIXTURES.listLarge), context.sizes.listLarge, 0, context.pattern);

/** One whole listing (`GET /fs/list` without a limit), as the web client loads a folder. */
function wholeListing(id: string, title: string, folder: "listSmall" | "listLarge"): Scenario {
  return {
    id,
    title,
    units: { ms: "ms", bytes: "B" },
    parameters: (sizes) => ({ entries: sizes[folder] }),
    prepare: folder === "listSmall" ? prepareSmall : prepareLarge,
    async run(context) {
      const response = await context.api.timedCall("listDirectory", listingQuery(context, FIXTURES[folder]));
      expectCount(response.value.entries.length, context.sizes[folder], id);
      context.answer(listingAnswer(response));
      return { ms: response.ms, bytes: response.bytes };
    },
  };
}

/** The large folder in parts (`GET /fs/list/parts`), as the web client loads it; `known`: again, with its tag. */
async function listingInParts(context: BenchContext, known?: string) {
  const more = known === undefined ? {} : { known };
  const url = context.api.url("listDirectoryParts", listingQuery(context, FIXTURES.listLarge, more));
  const started = performance.now();
  const response = await fetch(url);
  if (!response.ok || response.body === null)
    throw new Error(`HTTP ${response.status} of a listing in parts`);
  const decoder = new TextDecoder();
  let text = "";
  let firstMs = 0;
  for await (const chunk of response.body) {
    text += decoder.decode(chunk as Uint8Array, { stream: true });
    if (firstMs === 0 && text.includes("\n", text.indexOf("\n") + 1)) firstMs = performance.now() - started;
  }
  const ms = performance.now() - started;
  const items = text
    .trimEnd()
    .split("\n")
    .map((line) => ListingItemSchema.parse(JSON.parse(line)));
  return { ms, firstMs, bytes: Buffer.byteLength(text), items };
}

const inParts: readonly Scenario[] = [
  {
    id: "list-large-parts",
    title: "Listing of the 100,000-entry folder in parts",
    units: { ms: "ms", firstMs: "ms", bytes: "B" },
    parameters: (sizes) => ({ entries: sizes.listLarge }),
    prepare: prepareLarge,
    async run(context) {
      const { items, ...measured } = await listingInParts(context);
      const parts = items.flatMap((item) => (item.type === "part" ? [item] : []));
      const entries = parts.reduce((sum, part) => sum + part.names.length, 0);
      expectCount(entries, context.sizes.listLarge, "list-large-parts");
      context.answer(parts.map(({ times: _, ...part }) => part));
      return measured;
    },
  },
  {
    id: "list-large-unchanged",
    title: "The 100,000-entry folder again, unchanged",
    units: { ms: "ms", bytes: "B" },
    parameters: (sizes) => ({ entries: sizes.listLarge }),
    prepare: prepareLarge,
    async run(context) {
      const end = (await listingInParts(context)).items.at(-1);
      if (end?.type !== "end") throw new Error("the listing did not end");
      const { items, ms, bytes } = await listingInParts(context, end.tag);
      if (items.at(0)?.type !== "same") throw new Error("the folder counted as changed");
      return { ms, bytes };
    },
  },
];

export const listingScenarios: readonly Scenario[] = [
  wholeListing("list-small", "Listing of a folder with 10,000 entries", "listSmall"),
  wholeListing("list-large", "Listing of a folder with 100,000 entries", "listLarge"),
  ...inParts,
  {
    id: "list-large-first-page",
    title: "First page (limit) of the 100,000-entry folder",
    units: { ms: "ms", bytes: "B" },
    parameters: (sizes) => ({ entries: sizes.listLarge, limit: sizes.pageLimit }),
    prepare: prepareLarge,
    async run(context) {
      const limit = String(context.sizes.pageLimit);
      const response = await context.api.timedCall(
        "listDirectory",
        listingQuery(context, FIXTURES.listLarge, { limit }),
      );
      if (response.value.entries.length < context.sizes.pageLimit)
        throw new Error("the first page was short");
      context.answer(listingAnswer(response));
      return { ms: response.ms, bytes: response.bytes };
    },
  },
  {
    id: "list-large-paged",
    title: "The 100,000-entry folder page by page (cursor)",
    units: { ms: "ms", bytes: "B", pages: "count" },
    parameters: (sizes) => ({ entries: sizes.listLarge, limit: sizes.pageLimit * 5 }),
    prepare: prepareLarge,
    async run(context) {
      const limit = String(context.sizes.pageLimit * 5);
      const answers: TimedResponse<DirectoryListingDto>[] = [];
      let cursor: string | undefined;
      let entries = 0;
      let bytes = 0;
      let pages = 0;
      const started = performance.now();
      do {
        const response = await context.api.timedCall(
          "listDirectory",
          listingQuery(context, FIXTURES.listLarge, { limit, ...(cursor === undefined ? {} : { cursor }) }),
        );
        answers.push(response);
        entries += response.value.entries.length;
        bytes += response.bytes;
        pages += 1;
        cursor = response.value.complete ? undefined : response.value.cursor;
      } while (cursor !== undefined);
      const ms = performance.now() - started;
      expectCount(entries, context.sizes.listLarge, "list-large-paged");
      context.answer(answers.map(listingAnswer));
      return { ms, bytes, pages };
    },
  },
  {
    id: "list-large-filter",
    title: "Server-side name filter over the 100,000-entry folder",
    units: { ms: "ms", bytes: "B", matches: "count" },
    parameters: (sizes) => ({
      entries: sizes.listLarge,
      filter: `file-${String(sizes.listLarge - 1).slice(0, -1)}`,
    }),
    prepare: prepareLarge,
    async run(context) {
      // `file-9999` of 100,000 names matches file-9999 and file-99990 to file-99999 (11 entries).
      const filter = `file-${String(context.sizes.listLarge - 1).slice(0, -1)}`;
      const response = await context.api.timedCall(
        "listDirectory",
        listingQuery(context, FIXTURES.listLarge, { filter }),
      );
      if (response.value.entries.length === 0) throw new Error("the filter matched nothing");
      context.answer(listingAnswer(response));
      return { ms: response.ms, bytes: response.bytes, matches: response.value.entries.length };
    },
  },
  {
    id: "list-large-sorted",
    title: "Server-side sorting of the 100,000-entry folder",
    units: { ms: "ms" },
    parameters: (sizes) => ({ entries: sizes.listLarge }),
    // Offered when the listing contract grows a sort parameter; the run is written then.
    async unsupported() {
      return "sort" in routes.listDirectory.query.shape
        ? "the contract has a sort parameter, but this suite does not measure it yet"
        : "the listing API has no server-side sort (clients sort, web-core view sort)";
    },
    run: () => Promise.reject(new Error("not supported")),
  },
];
