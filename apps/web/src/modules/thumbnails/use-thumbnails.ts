import { formatPathText, type PluginDto } from "@fdash-app/contracts";
import { thumbnailLeading } from "@fdash-app/ui-kit";
import {
  COLUMN_BLOCK_ROWS,
  type CoreClient,
  LIST_THUMBNAIL_EDGE,
  renditionItems,
  THUMBNAILS_SETTING,
} from "@fdash-app/web-core";
import { useQueries } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { callValue } from "../../features/core-call.ts";
import { useFileTypes } from "../../features/plugins/use-file-types.ts";
import { usePluginList } from "../../features/plugins/use-plugin-list.ts";
import type { RowDecoratorProps, RowLeadingFor } from "../web-module.ts";
import { placeholderImage } from "./placeholder-image.ts";

const NO_PLUGINS: readonly PluginDto[] = [];

/**
 * The thumbnails of a list's rows (ADR-0034): with the device setting on, the rendition state and
 * placeholder of rows a rendition plugin may cover, asked in blocks of rows as the list scrolls
 * (`blocks`, like plugin columns) and cached by the query cache per file revision; the listing never
 * waits for them. Off, it asks nothing. A row with a rendition shows its placeholder, then the
 * picture, in place of its icon.
 */
export function useThumbnails(
  client: CoreClient,
  props: Pick<RowDecoratorProps, "rows" | "blocks" | "setting">,
): RowLeadingFor | undefined {
  const { rows, blocks, setting } = props;
  const shown = setting(THUMBNAILS_SETTING);
  const plugins = usePluginList().data ?? NO_PLUGINS;
  const fileTypes = useFileTypes();
  const asked = useMemo(
    () =>
      shown
        ? blocks.map((block) =>
            renditionItems(
              rows.slice(block * COLUMN_BLOCK_ROWS, (block + 1) * COLUMN_BLOCK_ROWS),
              plugins,
              fileTypes,
            ),
          )
        : [],
    [shown, blocks, rows, plugins, fileTypes],
  );
  const revisions = useMemo(() => {
    const byPath = new Map(rows.map((row) => [row.path, `${row.size ?? ""}\u0000${row.mtimeMs}`]));
    return (path: (typeof rows)[number]["path"]) => byPath.get(path) ?? "";
  }, [rows]);
  const answers = useQueries({
    queries: asked.map((items) => ({
      queryKey: [
        "thumbnails",
        items.map((item) => `${formatPathText(item.path)}\u0000${revisions(item.path)}\u0000${item.probe}`),
      ],
      enabled: items.length > 0,
      retry: false,
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: async () =>
        (await callValue(client.fileHints({ items: [...items], edge: LIST_THUMBNAIL_EDGE }))).items,
    })),
    combine: (results) => results.map((result) => result.data),
  });
  const byPath = useMemo(() => {
    const leading = new Map<string, ReturnType<typeof thumbnailLeading>>();
    asked.forEach((items, block) => {
      const answer = answers[block];
      items.forEach((item, index) => {
        const rendition = answer?.[index]?.rendition;
        if (rendition?.token === undefined) return;
        if (rendition.state !== "ready" && rendition.state !== "available") return;
        const placeholder = placeholderImage(rendition.placeholder);
        leading.set(
          formatPathText(item.path),
          thumbnailLeading({
            src: client.renditionUrl(rendition.token),
            ...(placeholder === undefined ? {} : { placeholder }),
          }),
        );
      });
    });
    return leading;
  }, [asked, answers, client]);
  const leadingFor = useCallback(
    (index: number) => {
      const row = rows[index];
      return row === undefined ? undefined : byPath.get(formatPathText(row.path));
    },
    [rows, byPath],
  );
  return byPath.size === 0 ? undefined : leadingFor;
}
