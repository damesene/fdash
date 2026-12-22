import { actions, type CommandHandler, type PathSegment, type VfsPath } from "@fdash-app/plugin-sdk/server";

const ZIP = ".zip";

/** Whether a name ends in `.zip`, any case. A name that is not UTF-8 never does. */
function isZipName(name: PathSegment | undefined): boolean {
  return name?.tag === "text" && name.val.length > ZIP.length && name.val.toLowerCase().endsWith(ZIP);
}

/** `photos.zip` → `photos`; other names stay as they are. */
function stem(name: PathSegment): PathSegment {
  return isZipName(name) ? { tag: "text", val: name.val.slice(0, -ZIP.length) } : name;
}

function child(folder: VfsPath, name: PathSegment): VfsPath {
  return { ...folder, segments: [...folder.segments, name] };
}

/**
 * "Unpack here" and "Unpack to folder": one `unpack` operation per selected zip archive, into the
 * current folder or into a new folder named after the archive. fdash previews the plan, applies
 * its conflict policy (ask) and runs it as a job.
 */
export function unpackCommand(into: "here" | "folder"): CommandHandler {
  return (request) => {
    const archives = request.selection.filter((path) => isZipName(path.segments.at(-1)));
    if (archives.length === 0) return actions.message("info", "Select a .zip archive to unpack.");
    const cwd = request.cwd;
    if (cwd === undefined || cwd.mounts.length > 0) {
      return actions.message("info", "Open a folder outside archives to unpack into.");
    }
    return actions.submitPlan({
      title: archives.length === 1 ? "Unpack the archive" : `Unpack ${archives.length} archives`,
      conflictPolicy: "ask",
      operations: archives.map((archive) => {
        const name = archive.segments.at(-1);
        const output = into === "here" || name === undefined ? cwd : child(cwd, stem(name));
        return {
          tag: "pluginOperation",
          val: { operationId: "unpack", input: null, inputs: [archive], declaredOutputs: [output] },
        };
      }),
    });
  };
}

/**
 * "Unpack" (owner decision 2026-12-21, ADR-0027): a job that waits on the jobs bar until the user
 * opens the folder to unpack into and presses Start; it unpacks each selected archive into a new
 * folder named after it there (`backup.zip` into `backup`). Items that exist are skipped. Unlike
 * the other commands it needs no current folder: Start says where.
 */
export const unpackLaterCommand: CommandHandler = (request) => {
  const archives = request.selection.filter((path) => isZipName(path.segments.at(-1)));
  const [first] = archives;
  const firstName = first?.segments.at(-1);
  if (first === undefined || firstName?.tag !== "text") {
    return actions.message("info", "Select a .zip archive to unpack.");
  }
  return actions.createDraft({
    title: archives.length === 1 ? `Unpack ${firstName.val}` : `Unpack ${archives.length} archives`,
    conflictPolicy: "skip",
    operations: archives.map((archive) => {
      const name = archive.segments.at(-1);
      return {
        operationId: "unpack",
        input: null,
        inputs: [archive],
        declaredOutputs: [{ segments: name === undefined ? [] : [stem(name)] }],
      };
    }),
  });
};

/**
 * "Pack": the selection into a new zip archive in the current folder, named after the single
 * selected item or after the current folder (`archive.zip` at a root).
 */
export const packCommand: CommandHandler = (request) => {
  const items = request.selection;
  if (items.length === 0) return actions.message("info", "Select the files and folders to pack.");
  const cwd = request.cwd;
  if (cwd === undefined || cwd.mounts.length > 0) {
    return actions.message("info", "Open a folder outside archives to pack into.");
  }
  const single = items.length === 1 ? items[0]?.segments.at(-1) : undefined;
  const base = single ?? cwd.segments.at(-1);
  const name: PathSegment =
    base?.tag === "text"
      ? { tag: "text", val: `${stem(base).val}${ZIP}` }
      : { tag: "text", val: `archive${ZIP}` };
  return actions.submitPlan({
    title: "Pack into a zip archive",
    conflictPolicy: "ask",
    operations: [
      {
        tag: "pluginOperation",
        val: { operationId: "pack", input: null, inputs: [...items], declaredOutputs: [child(cwd, name)] },
      },
    ],
  });
};
