import { defaultFittedEdge, fittedEdge, type VfsPathDto } from "@fdash-app/contracts";
import type { DeviceKind } from "../settings/device-kind.ts";
import type { FrameCallResult, FrameCalls } from "./frame-calls.ts";

/**
 * The opened file's rendition fitted to the frame (ADR-0034, viewer use): asked at the frame's
 * longer edge, the most a fitted picture covers; when the answer tells the source's pixel size
 * and the picture fitted by it fits a smaller size, asked again at that size (a hints answer
 * only, no image bytes), so a 4:3 photo in a 1280 x 720 frame gets 1024, not 2048. Only a phone gets at most 1024
 * whatever it needs, not a small panel (ADR-0053); the image viewer's "Auto" asks by the same rule.
 */
export async function fittedRendition(
  calls: FrameCalls,
  path: VfsPathDto,
  frame: { readonly width: number; readonly height: number; readonly devicePixelRatio: number },
  device: DeviceKind,
): Promise<FrameCallResult> {
  const edgeFor = device === "phone" ? defaultFittedEdge : fittedEdge;
  // With facts: the placeholder and the source's size even when no list showed thumbnails.
  const first = await calls.rendition(path, edgeFor(frame, frame.devicePixelRatio, undefined), true);
  if (!first.ok) return first;
  const answer = first.value as {
    readonly edge?: number;
    readonly pixelSize?: { width: number; height: number };
  };
  if (answer.pixelSize === undefined || answer.edge === undefined) return first;
  const fitted = edgeFor(frame, frame.devicePixelRatio, answer.pixelSize);
  // Rendition sizes double (128 to 2048): a smaller one exists only at half the answered size.
  if (fitted > answer.edge / 2) return first;
  const smaller = await calls.rendition(path, fitted);
  if (!smaller.ok) return first;
  // The size is the same file's; keep it when the second answer has none.
  return { ok: true, value: { pixelSize: answer.pixelSize, ...(smaller.value as object) } };
}
