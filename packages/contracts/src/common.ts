import { z } from "zod";

/**
 * Building blocks shared by every wire format. Contracts know nothing about the domain: they only
 * describe shapes. Semantic validation (for example full path rules) happens where DTOs are mapped
 * to domain types.
 */

/** Id of a configured root (`fdash.yaml`). */
export const ROOT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** `pluginId.providerId`: a VFS provider contributed by a plugin. */
export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}\.[a-z0-9][a-z0-9-]{0,63}$/;

export const ProviderIdSchema = z.string().regex(PROVIDER_ID_PATTERN);

export const RootIdSchema = z.string().regex(ROOT_ID_PATTERN);

/**
 * One name. A string when the name is valid UTF-8; otherwise `{ bytes }`, the raw name bytes in
 * base64, so names that are not valid UTF-8 (possible on Linux) survive any JSON implementation
 * unchanged and every file can be opened, copied and renamed (ADR-0004). No Unicode normalisation.
 */
export const PathSegmentSchema = z.union([
  z.string().min(1).max(4096),
  z.strictObject({ bytes: z.base64().min(1).max(5464) }),
]);

/** A mount: a file opened as a folder by a plugin VFS provider. */
export interface MountDto {
  source: VfsPathDto;
  providerId: string;
}

// `| undefined` matches zod's optional output under exactOptionalPropertyTypes.

/**
 * A location on the wire and in storage: the configured root holding the data, the mount when the
 * location is inside an opened archive (`source` nests for an archive in an archive), and name
 * segments relative to the root or mount directory. The text form `/media/a.zip//acme-zip.zip:/x`
 * is for display and URLs only (`VfsPath.toString` in the domain). Shape only; the domain checks
 * names and the nesting limit.
 */
export interface VfsPathDto {
  rootId: string;
  mount?: MountDto | undefined;
  segments: PathSegmentDto[];
}

export type PathSegmentDto = z.infer<typeof PathSegmentSchema>;

export const VfsPathSchema: z.ZodType<VfsPathDto> = z.strictObject({
  rootId: RootIdSchema,
  get mount() {
    return MountSchema.optional();
  },
  segments: z.array(PathSegmentSchema).max(1024),
});

export const MountSchema: z.ZodType<MountDto> = z.strictObject({
  get source() {
    return VfsPathSchema;
  },
  providerId: ProviderIdSchema,
});

/**
 * The text form of a path in a URL query (`?path=/media/Movies/a%20b`). Only for GET routes and
 * links; the server parses it with the domain parser. Request and response bodies use
 * {@link VfsPathSchema}.
 */
export const VfsPathTextSchema = z.string().min(2).max(32_768);

export const IdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Milliseconds since the Unix epoch. */
export const TimestampSchema = z.int().nonnegative();
/**
 * A file's modification time in whole milliseconds since the Unix epoch. May be negative (files dated
 * before 1970); adapters truncate fractional OS times.
 */
export const FileTimeSchema = z.int();

export const ConflictPolicySchema = z.enum(["ask", "overwrite", "skip", "rename", "overwriteIfNewer"]);

export const ConflictResolutionSchema = z.enum(["overwrite", "skip", "rename"]);

export const ERROR_CODES = [
  "NOT_FOUND",
  "ALREADY_EXISTS",
  "PERMISSION_DENIED",
  "OUTSIDE_ROOT",
  "NOT_A_DIRECTORY",
  "ROOT_READ_ONLY",
  "INVALID_NAME",
  "CYCLE",
  "NO_SPACE",
  "IO_ERROR",
  "CANCELLED",
  "CONFLICT",
  "INVALID_TRANSITION",
  "PLUGIN_ERROR",
  "VALIDATION_ERROR",
  "UNSUPPORTED",
  "WORKER_CRASHED",
  "WORKER_UNRESPONSIVE",
  "PROTOCOL_ERROR",
  "PLAN_EXPIRED",
  /** An upload job ended because its bytes stopped coming (API 2.2, ADR-0029). */
  "UPLOAD_INTERRUPTED",
  /** A download job ended because its browser request is gone (API 4.3, ADR-0033). */
  "DOWNLOAD_INTERRUPTED",
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);

/** The error object used by HTTP, WebSocket and IPC alike. */
export const ErrorBodySchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});

/** HTTP error responses: `{ "error": { code, message, details } }`. */
export const ApiErrorSchema = z.object({ error: ErrorBodySchema });

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export type ErrorBody = z.infer<typeof ErrorBodySchema>;
export type ApiError = z.infer<typeof ApiErrorSchema>;
export type ConflictPolicyDto = z.infer<typeof ConflictPolicySchema>;
export type ConflictResolutionDto = z.infer<typeof ConflictResolutionSchema>;
