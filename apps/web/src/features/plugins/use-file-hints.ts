import { type FileHintDto, formatPathText, type PluginDto } from "@fdash-app/contracts";
import type { FileListRow } from "@fdash-app/ui-kit";
import {
  COLUMN_BLOCK_ROWS,
  hintItems,
  LIST_THUMBNAIL_EDGE,
  probedType,
  type Row,
  rowIcon,
} from "@fdash-app/web-core";
import { useQueries } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { placeholderImage } from "./placeholder-image.ts";
import { useFileTypes } from "./use-file-types.ts";
import { usePluginList } from "./use-plugin-list.ts";

const NO_PLUGINS: readonly PluginDto[] = [];

/** What was asked of a row and what the core answered (absent until it has). */
interface RowHint {
  readonly probe: boolean;
  readonly rendition: boolean;
  readonly hint: FileHintDto | undefined;
}

/**
 * File hints for the rows a list shows (ADR-0034): the content probe of rows whose type waits for
 * it and, with thumbnails on, the rendition state and placeholder of rows a rendition plugin may
 * cover (`thumbnails`, the device setting). Asked in blocks of rows as the list scrolls (`blocks`, like plugin columns), cached by
 * the query cache; the listing never waits for them. `withHints` gives the rows their probed type
 * icon (the neutral icon until the probe answers) and their thumbnail.
 */
export function useFileHints(rows: readonly Row[], blocks: readonly number[], thumbnails: boolean) {
  const client = useCoreClient();
  const plugins = usePluginList().data ?? NO_PLUGINS;
  const fileTypes = useFileTypes();
  const asked = useMemo(
    () =>
      blocks.map((block) =>
        hintItems(
          rows.slice(block * COLUMN_BLOCK_ROWS, (block + 1) * COLUMN_BLOCK_ROWS),
          plugins,
          fileTypes,
          thumbnails,
        ),
      ),
    [blocks, rows, plugins, fileTypes, thumbnails],
  );
  const answers = useQueries({
    queries: asked.map((items) => ({
      queryKey: [
        "file-hints",
        items.map((item) => `${formatPathText(item.path)}\u0000${item.probe}\u0000${item.rendition}`),
      ],
      enabled: items.length > 0,
      retry: false,
      staleTime: 60_000,
      queryFn: async () =>
        (await callValue(client.fileHints({ items: [...items], edge: LIST_THUMBNAIL_EDGE }))).items,
    })),
    combine: (results) => results.map((result) => result.data),
  });
  const byPath = useMemo(() => {
    const hints = new Map<string, RowHint>();
    asked.forEach((items, block) => {
      const answer = answers[block];
      items.forEach((item, index) => {
        hints.set(formatPathText(item.path), {
          probe: item.probe,
          rendition: item.rendition,
          hint: answer?.[index],
        });
      });
    });
    return hints;
  }, [asked, answers]);

  return useCallback(
    (cells: readonly FileListRow[]): readonly FileListRow[] => {
      if (byPath.size === 0) return cells;
      return cells.map((cell, index) => {
        const row = rows[index];
        const known = row === undefined ? undefined : byPath.get(formatPathText(row.path));
        if (row === undefined || known === undefined) return cell;
        let shown = cell;
        if (known.probe) {
          const { icon, fileType } = rowIcon(row, fileTypes, { probed: probedType(true, known.hint) });
          const { iconSvg: _old, ...rest } = cell;
          shown = fileType === undefined ? { ...rest, icon } : { ...rest, icon, iconSvg: fileType.iconSvg };
        }
        const rendition = known.hint?.rendition;
        if (!known.rendition || rendition?.token === undefined) return shown;
        if (rendition.state !== "ready" && rendition.state !== "available") return shown;
        const placeholder = placeholderImage(rendition.placeholder);
        return {
          ...shown,
          thumbnail: {
            src: client.renditionUrl(rendition.token),
            ...(placeholder === undefined ? {} : { placeholder }),
          },
        };
      });
    },
    [byPath, rows, fileTypes, client],
  );
}
