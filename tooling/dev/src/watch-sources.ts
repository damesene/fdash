import { watch } from "node:fs";
import { basename } from "node:path";

/** Folders of sources, and what of them counts; only `recursive` ones with what is below them. */
export interface SourceFolder {
  readonly path: string;
  readonly recursive: boolean;
  readonly files: RegExp;
}

/** Built output and dependencies, which change by building, and tests, which are in no server. */
const IGNORED = /(?:^|[\\/])(?:node_modules|dist|target)(?:[\\/]|$)|\.test\.tsx?$/;
/** Saving, formatting and switching a branch change files one after another. */
const SETTLE_MS = 300;

/** Calls back once after the files of any of the folders have changed. */
export function watchSources(folders: readonly SourceFolder[], onChange: () => void): void {
  let timer: NodeJS.Timeout | undefined;
  for (const { path, recursive, files } of folders) {
    watch(path, { recursive }, (_event, file) => {
      if (file === null || !files.test(basename(file)) || IGNORED.test(file)) return;
      clearTimeout(timer);
      timer = setTimeout(onChange, SETTLE_MS);
    });
  }
}
