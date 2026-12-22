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

/** The `name` field of a form's answer. */
function answeredName(values: unknown): unknown {
  return typeof values === "object" && values !== null && !Array.isArray(values)
    ? (values as { readonly name?: unknown }).name
    : undefined;
}

/** A name typed into a form, or why it cannot be one entry's name. Names are never normalised. */
function typedName(value: unknown): PathSegment | string {
  if (typeof value !== "string" || value === "") return "Enter a name.";
  if (value === "." || value === ".." || value.includes("/") || value.includes("\0")) {
    return `"${value}" cannot be a name: no "/", and not "." or "..".`;
  }
  return { tag: "text", val: value };
}

/** A one-field form asking for a name; its answer comes back to `commandId`. */
function nameForm(commandId: string, title: string, label: string, initial: string) {
  return actions.openForm({
    title,
    schema: {
      type: "object",
      properties: { name: { type: "string", title: label, minLength: 1, maxLength: 255 } },
      required: ["name"],
    },
    initialValues: { name: initial },
    submitCommand: commandId,
  });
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
 * "Unpack to…" (SDK 0.5 forms): asks for the name of the folder to unpack into, below the current
 * folder; it starts as the archive's name without `.zip`. One archive unpacks into that folder,
 * several each into a folder named after it inside it.
 */
export const unpackToCommand: CommandHandler = (request) => {
  const archives = request.selection.filter((path) => isZipName(path.segments.at(-1)));
  const [first] = archives;
  const firstName = first?.segments.at(-1);
  if (first === undefined || firstName === undefined)
    return actions.message("info", "Select a .zip archive to unpack.");
  const cwd = request.cwd;
  if (cwd === undefined || cwd.mounts.length > 0) {
    return actions.message("info", "Open a folder outside archives to unpack into.");
  }
  if (request.formValues === undefined) {
    const suggested = archives.length === 1 && firstName.tag === "text" ? stem(firstName).val : "unpacked";
    return nameForm("archive-zip.unpack-to", "Unpack to", "Folder name", suggested);
  }
  const name = typedName(answeredName(request.formValues));
  if (typeof name === "string") return actions.message("error", name);
  const target = child(cwd, name);
  return actions.submitPlan({
    title: archives.length === 1 ? "Unpack the archive" : `Unpack ${archives.length} archives`,
    conflictPolicy: "ask",
    operations: archives.map((archive) => {
      const archiveName = archive.segments.at(-1);
      const output =
        archives.length === 1 || archiveName === undefined ? target : child(target, stem(archiveName));
      return {
        tag: "pluginOperation",
        val: { operationId: "unpack", input: null, inputs: [archive], declaredOutputs: [output] },
      };
    }),
  });
};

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
 * "Pack into zip": asks for the archive's name (SDK 0.5 forms), suggesting one after the single
 * selected item or the current folder (`archive.zip` at a root), then packs the selection into it
 * in the current folder. A name without `.zip` gets it.
 */
export const packCommand: CommandHandler = (request) => {
  const items = request.selection;
  if (items.length === 0) return actions.message("info", "Select the files and folders to pack.");
  const cwd = request.cwd;
  if (cwd === undefined || cwd.mounts.length > 0) {
    return actions.message("info", "Open a folder outside archives to pack into.");
  }
  if (request.formValues === undefined) {
    const single = items.length === 1 ? items[0]?.segments.at(-1) : undefined;
    const base = single ?? cwd.segments.at(-1);
    const suggested = base?.tag === "text" ? `${stem(base).val}${ZIP}` : `archive${ZIP}`;
    return nameForm("archive-zip.pack", "Pack into zip", "Archive name", suggested);
  }
  const typed = typedName(answeredName(request.formValues));
  if (typeof typed === "string") return actions.message("error", typed);
  const name: PathSegment = isZipName(typed) ? typed : { tag: "text", val: `${typed.val}${ZIP}` };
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
