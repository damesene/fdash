import { z } from "zod";
import { PathSegmentSchema, VfsPathSchema } from "./common.ts";

/**
 * What a job does, as data (API 2.0, owner decision 2026-12-21): the core never sends a finished
 * sentence for a job; clients render a short form ("Copy · a.txt") and a long form
 * (`Copy "a.txt" to /work/dst`) from it in their language (web-core `job-label.ts`). Names are
 * path segments, so names that are not UTF-8 stay exact.
 */

/** Most names `items` carries; with more items a client says how many there are. */
export const MAX_JOB_LABEL_NAMES = 2;

/** The items a job works on: the first few names and how many there are in all. */
export const JobLabelItemsSchema = z.object({
  names: z.array(PathSegmentSchema).max(MAX_JOB_LABEL_NAMES),
  count: z.int().nonnegative(),
});

/** Copy or move; `target` is absent while a clipboard draft waits for Start (a cut is a move). */
const TransferLabelSchema = z.object({
  kind: z.enum(["copy", "move"]),
  items: JobLabelItemsSchema,
  target: VfsPathSchema.optional(),
});

const DeleteLabelSchema = z.object({ kind: z.literal("delete"), items: JobLabelItemsSchema });

/** Rename the one item of `items` to `newName`. */
const RenameLabelSchema = z.object({
  kind: z.literal("rename"),
  items: JobLabelItemsSchema,
  newName: PathSegmentSchema,
});

/** Create the folders `items` (the first ones of a tree) in `target`. */
const NewFolderLabelSchema = z.object({
  kind: z.literal("newFolder"),
  items: JobLabelItemsSchema,
  target: VfsPathSchema,
});

/**
 * A plugin's job: `title` is the plugin's own wording (the title of its plan, task or waiting job,
 * else its command's title from the manifest), `items` the selection when the title does not name
 * it. Clients render "<title> · <items>", or the title alone.
 */
const PluginLabelSchema = z.object({
  kind: z.literal("plugin"),
  pluginId: z.string().min(1),
  commandId: z.string().min(1).optional(),
  title: z.string(),
  items: JobLabelItemsSchema.optional(),
});

/**
 * Upload `items` (the top-level names of the files and folders chosen or dropped) into `target`
 * (API 2.2, ADR-0029).
 */
const UploadLabelSchema = z.object({
  kind: z.literal("upload"),
  items: JobLabelItemsSchema,
  target: VfsPathSchema,
});

/**
 * Download `items` (one folder, or several items of one folder) packed into one file named
 * `fileName` (API 4.3, ADR-0033).
 */
const DownloadLabelSchema = z.object({
  kind: z.literal("download"),
  items: JobLabelItemsSchema,
  fileName: PathSegmentSchema,
});

/** A job stored before labels were structured: its text label, shown as it is. */
const TextLabelSchema = z.object({ kind: z.literal("text"), text: z.string() });

export const JobLabelSchema = z.discriminatedUnion("kind", [
  TransferLabelSchema,
  DeleteLabelSchema,
  RenameLabelSchema,
  NewFolderLabelSchema,
  PluginLabelSchema,
  UploadLabelSchema,
  DownloadLabelSchema,
  TextLabelSchema,
]);

export type JobLabelDto = z.infer<typeof JobLabelSchema>;
export type JobLabelItemsDto = z.infer<typeof JobLabelItemsSchema>;
