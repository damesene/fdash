import { formatPathText, type PluginDto, RENDITION_TOKEN_STEP_MS } from "@fdash-app/contracts";
import { thumbnailLeading } from "@fdash-app/ui-kit";
import {
  COLUMN_BLOCK_ROWS,
  type CoreClient,
  LIST_THUMBNAIL_EDGE,
  type RenditionItem,
  type Row,
  renditionItems,
  THUMBNAILS_SETTING,
} from "@fdash-app/web-core";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import { callValue } from "../../features/core-call.ts";
import { useFileTypes } from "../../features/plugins/use-file-types.ts";
import { usePluginList } from "../../features/plugins/use-plugin-list.ts";
import type { RowDecoratorProps, RowLeadingFor } from "../web-module.ts";
import { placeholderImage } from "./placeholder-image.ts";

const NO_PLUGINS: readonly PluginDto[] = [];

/** Names the items of a block and the revision of each one's file. */
function queryKeyOf(items: readonly RenditionItem[], rows: readonly Row[]) {
  const asked = new Set(items.map((item) => item.path));
  const revisions = new Map(
    rows
      .filter((row) => row.kind === "file" && asked.has(row.path))
      .map((row) => [row.path, `${row.size ?? ""}\u0000${row.mtimeMs}`]),
  );
  return [
    "thumbnails",
    items.map(
      (item) => `${formatPathText(item.path)}\u0000${revisions.get(item.path) ?? ""}\u0000${item.probe}`,
    ),
  ];
}

/**
 * The thumbnails of a list's rows (ADR-0034): with the setting on, the rendition state and
 * placeholder of rows a rendition plugin may cover, asked in blocks of rows as the list scrolls
 * (`blocks`, like plugin columns) and cached by the query cache per file revision; the listing never
 * waits for them. Off, it asks nothing. A row with a rendition shows its placeholder, then the
 * picture, in place of its icon. Rendition tokens expire within a day (ADR-0034 amendment
 * 2026-12-23): hints are asked again every token step, and once more for a block whose picture
 * failed to load with a token not seen failing before, so an expired token is replaced without a
 * visible error (a picture that fails with a fresh token keeps the icon).
 */
export function useThumbnails(
  client: CoreClient,
  props: Pick<RowDecoratorProps, "rows" | "blocks" | "setting">,
): RowLeadingFor | undefined {
  const { rows, blocks, setting } = props;
  const shown = setting(THUMBNAILS_SETTING);
  const plugins = usePluginList().data ?? NO_PLUGINS;
  const fileTypes = useFileTypes();
  const { asked, keys } = useMemo(() => {
    const inView = (shown ? blocks : []).map((block) =>
      rows.slice(block * COLUMN_BLOCK_ROWS, (block + 1) * COLUMN_BLOCK_ROWS),
    );
    const items = inView.map((block) => renditionItems(block, plugins, fileTypes));
    return { asked: items, keys: items.map((ofBlock, index) => queryKeyOf(ofBlock, inView[index] ?? [])) };
  }, [shown, blocks, rows, plugins, fileTypes]);
  const queryClient = useQueryClient();
  const answers = useQueries({
    queries: asked.map((items, block) => ({
      queryKey: keys[block] ?? [],
      enabled: items.length > 0,
      retry: false,
      staleTime: RENDITION_TOKEN_STEP_MS,
      refetchInterval: RENDITION_TOKEN_STEP_MS,
      // The interval rests while the page is hidden: tokens past their step are renewed on return.
      refetchOnWindowFocus: true,
      queryFn: async () =>
        (await callValue(client.fileHints({ body: { items: [...items], edge: LIST_THUMBNAIL_EDGE } }))).items,
    })),
    combine: (results) => results.map((result) => result.data),
  });
  const failedTokens = useRef(new Set<string>());
  const byPath = useMemo(() => {
    const leading = new Map<string, ReturnType<typeof thumbnailLeading>>();
    asked.forEach((items, block) => {
      const answer = answers[block];
      const key = keys[block];
      items.forEach((item, index) => {
        const rendition = answer?.[index]?.rendition;
        if (rendition?.token === undefined) return;
        if (rendition.state !== "ready" && rendition.state !== "available") return;
        const placeholder = placeholderImage(rendition.placeholder);
        const { token } = rendition;
        const onFailed = () => {
          if (failedTokens.current.has(token)) return;
          failedTokens.current.add(token);
          if (key !== undefined) void queryClient.refetchQueries({ queryKey: key, exact: true });
        };
        leading.set(
          formatPathText(item.path),
          thumbnailLeading({
            src: client.renditionUrl(token),
            ...(placeholder === undefined ? {} : { placeholder }),
            onFailed,
          }),
        );
      });
    });
    return leading;
  }, [asked, answers, client, keys, queryClient]);
  const leadingFor = useCallback(
    (index: number) => {
      const row = rows[index];
      return row === undefined ? undefined : byPath.get(formatPathText(row.path));
    },
    [rows, byPath],
  );
  return byPath.size === 0 ? undefined : leadingFor;
}
