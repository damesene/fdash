import { columnBlocks } from "@fdash-app/web-core";
import { useCallback, useMemo, useState } from "react";

/**
 * The blocks of rows a list shows (`COLUMN_BLOCK_ROWS` each), from its visible range: what plugin
 * columns and file hints ask for, so scrolling reuses the answers of blocks already asked.
 */
export function useVisibleBlocks() {
  const [range, setRange] = useState<readonly [number, number]>([0, 0]);
  const onVisibleRange = useCallback((first: number, last: number) => setRange([first, last]), []);
  const blocks = useMemo(() => columnBlocks(range[0], range[1]), [range]);
  return { blocks, onVisibleRange };
}
