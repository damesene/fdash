import { z } from "zod";
import { MAX_STREAM_ID } from "./link-frames.ts";

/**
 * The link between the Rust core and the process that compiles one WebAssembly plugin for this machine
 * (ADR-0042): one request, one answer, then the process ends. The compiler reads and writes no files. The
 * component and its compiled form travel as byte streams, which a message names before or after their first
 * frame. The Node core has no such process.
 */

const StreamIdSchema = z.number().int().min(1).max(MAX_STREAM_ID);

/** The core's only message. */
export const CompileRequestSchema = z.object({
  type: z.literal("compile"),
  /** The bytes of the component. */
  stream: StreamIdSchema,
  /** Nobody waits for it: other programs on the machine come first. */
  background: z.boolean(),
});

/** The compiler's only message. */
export const CompileAnswerSchema = z.discriminatedUnion("type", [
  /** The bytes of the compiled component. */
  z.object({ type: z.literal("compiled"), stream: StreamIdSchema }),
  /** The component cannot be compiled; the reason is for the plugin's author. */
  z.object({ type: z.literal("failed"), reason: z.string().max(4_096) }),
]);
