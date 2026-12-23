import type { FileHint } from "@fdash-app/application";
import type { FileHintDto } from "@fdash-app/contracts";
import { ok, type VfsPath } from "@fdash-app/domain";
import type { JsonHandlers } from "../dispatch/api-types.ts";
import type { HandlerContext } from "../dispatch/handler-context.ts";
import { fromPathDto } from "../wire/path-dto.ts";

/**
 * Hints for listed files (ADR-0034, API 5.3.0): content probes, rendition states, tokens and
 * placeholders. The renditions themselves are a stream route (`renditionContent`).
 */
export function renditionHandlers({ core }: HandlerContext): Pick<JsonHandlers, "fileHints"> {
  const { useCases } = core;
  return {
    fileHints: async ({ identity, body }) => {
      const items: {
        path: VfsPath;
        probe?: boolean;
        anyType?: boolean;
        rendition?: boolean;
        facts?: boolean;
      }[] = [];
      for (const item of body.items) {
        const path = fromPathDto(item.path);
        if (!path.ok) return path;
        items.push({
          path: path.value,
          ...(item.probe === undefined ? {} : { probe: item.probe }),
          ...(item.anyType === undefined ? {} : { anyType: item.anyType }),
          ...(item.rendition === undefined ? {} : { rendition: item.rendition }),
          ...(item.facts === undefined ? {} : { facts: item.facts }),
        });
      }
      const hints = await useCases.getFileHints.execute(identity, items, body.edge);
      return hints.ok ? ok({ items: hints.value.map(toFileHintDto) }) : hints;
    },
  };
}

function toFileHintDto(hint: FileHint): FileHintDto {
  return {
    ...(hint.contentType === undefined ? {} : { contentType: hint.contentType }),
    ...(hint.rendition === undefined ? {} : { rendition: { ...hint.rendition } }),
    ...(hint.error === undefined ? {} : { error: hint.error }),
  };
}
