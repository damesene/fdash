import type { VfsPathDto } from "@fdash/contracts";
import { useCallback, useRef, useState } from "react";

/** An open folder picker: its title and whether a folder may be chosen. */
export interface FolderPickerRequest {
  readonly title: string;
  /** Whether `path` may be chosen (for example only writable folders as a copy target). */
  readonly canChoose: (path: VfsPathDto) => boolean;
}

/**
 * The folder picker (brief 11.5) as a function that returns the chosen folder: `pick` opens the
 * dialog and resolves to the folder, or `null` when the user cancels. Copy to, Move to, F5 and F6
 * in the single layout use it, and so can any later flow that needs a folder (the share target).
 * One picker is open at a time; opening another cancels the first.
 */
export function useFolderPicker() {
  const [request, setRequest] = useState<FolderPickerRequest | null>(null);
  const resolver = useRef<((path: VfsPathDto | null) => void) | null>(null);

  const finish = useCallback((path: VfsPathDto | null) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    resolve?.(path);
  }, []);

  const pick = useCallback((next: FolderPickerRequest): Promise<VfsPathDto | null> => {
    resolver.current?.(null);
    return new Promise((resolve) => {
      resolver.current = resolve;
      setRequest(next);
    });
  }, []);

  return { request, pick, finish };
}
