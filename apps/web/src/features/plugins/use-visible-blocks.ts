import { columnBlocks } from "@fdash-app/web-core";
import { useCallback, useState } from "react";

/**
 * The blocks of rows a list shows (`COLUMN_BLOCK_ROWS` each), from its visible range: what plugin
 * columns and file hints ask for, so scrolling reuses the answers of blocks already asked. The
 * array stays the same while the list scrolls within its blocks, so nothing is worked out again.
 */
export function useVisibleBlocks() {
  const [blocks, setBlocks] = useState<readonly number[]>([]);
  const onVisibleRange = useCallback((first: number, last: number) => {
    const next = columnBlocks(first, last);
    // Blocks follow one another: the same first one and as many are the same blocks.
    setBlocks((current) => (current.length === next.length && current[0] === next[0] ? current : next));
  }, []);
  return { blocks, onVisibleRange };
}
