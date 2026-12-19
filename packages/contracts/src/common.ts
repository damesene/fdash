import { z } from "zod";

/**
 * Building blocks shared by every wire format. Contracts know nothing about the domain: they only
 * describe shapes. Semantic validation (for example full path rules) happens where DTOs are mapped
 * to domain types.
 */

export const ROOT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export const RootIdSchema = z.string().regex(ROOT_ID_PATTERN);

/** `rootId:/a/b`. Only the shape is checked here; segment rules are checked by the domain. */
export const VfsPathStringSchema = z
  .string()
  .max(32_768)
  .regex(/^[a-z0-9][a-z0-9_-]{0,31}:\/.*$/s, "Expected 'rootId:/path'");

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
