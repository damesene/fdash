import type { VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  type EntryName,
  err,
  ok,
  type Result,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import type { ExecutionState } from "./execution-state.ts";
import { outsideOutputs, PluginOutput } from "./plugin-output.ts";
import type { OperationIo, OutputSink, PluginOperationStep } from "./types.ts";

type OutputKind = "file" | "directory";

/**
 * A `pluginOperation` step (brief 8.1, ADR-0003): the plugin's code runs in a sandbox of the
 * worker and writes only its declared outputs, each file through a partial file next to its target
 * that is renamed into place when the plugin's stream ends, with the plan's conflict policy. A
 * directory output is created when missing. Each output file is a step of its own, so a resumed
 * job skips the files it already wrote; when the operation fails, the folders it created and left
 * empty are removed again, like the partial files of core steps.
 */
export async function runPluginOperation(
  state: ExecutionState,
  index: number,
  operation: PluginOperationStep,
): Promise<Result<void, DomainError>> {
  const runner = state.input.plugins;
  if (runner === undefined)
    return err(domainError("UNSUPPORTED", "This worker cannot run plugin operations"));
  const kind = runner.outputKind(operation.pluginId, operation.operationId);
  if (kind === undefined) {
    return err(
      domainError("PLUGIN_ERROR", `The plugin does not declare the operation '${operation.operationId}'`, {
        pluginId: operation.pluginId,
        reason: "unknownOperation",
      }),
    );
  }
  const ref = stepRef(index, []);
  const target = operation.declaredOutputs[0];
  const { seq } = state.startStep(ref, operation.inputs[0]);
  const scope = new OutputScope(state, index, operation, kind);
  const paths = target === undefined ? {} : { target };
  const ready = await scope.prepare();
  const ran = ready.ok ? await runner.run(operation, scope.io()) : ready;
  if (!ran.ok) {
    await scope.removeCreatedFolders();
    state.failStep(seq, index, ref, ran.error, paths);
    return ran;
  }
  state.finishStep(seq, index, ref, "done", paths);
  state.progress.addItems(1);
  return ok();
}

/** The declared outputs of one running operation: the only places its plugin may write. */
class OutputScope {
  readonly #state: ExecutionState;
  readonly #index: number;
  readonly #operation: PluginOperationStep;
  readonly #kind: OutputKind;
  /** Folders that exist (checked or created), by text form. */
  readonly #folders = new Set<string>();
  /** Folders this operation created, in creation order. */
  readonly #created: VfsPath[] = [];
  #totalsAdded = false;

  constructor(state: ExecutionState, index: number, operation: PluginOperationStep, kind: OutputKind) {
    this.#state = state;
    this.#index = index;
    this.#operation = operation;
    this.#kind = kind;
  }

  /** A directory output is created when missing. */
  async prepare(): Promise<Result<void, DomainError>> {
    if (this.#kind === "file") return ok();
    for (const output of this.#operation.declaredOutputs) {
      const made = await this.#ensureFolder(output);
      if (!made.ok) return made;
    }
    return ok();
  }

  io(): OperationIo {
    return {
      signal: this.#state.input.signal,
      input: (path) => this.#input(path),
      mkdir: (path) => this.#mkdir(path),
      begin: (path, mtimeMs) => this.#begin(path, mtimeMs),
      progress: (update) => {
        if (this.#totalsAdded || (update.bytesTotal === undefined && update.itemsTotal === undefined)) return;
        this.#totalsAdded = true;
        this.#state.progress.addTotals(update.itemsTotal ?? 0, update.bytesTotal ?? 0);
      },
    };
  }

  /** Folders created by the operation that are still empty, deepest first. */
  async removeCreatedFolders(): Promise<void> {
    for (const folder of [...this.#created].reverse()) {
      const provider = this.#state.provider(folder);
      if (provider.ok) await provider.value.remove(folder, { recursive: false });
    }
  }

  #input(path: VfsPath): Result<VfsProvider, DomainError> {
    if (!this.#operation.inputs.some((input) => input.contains(path))) {
      return err(
        domainError("PERMISSION_DENIED", "The operation may read only its inputs", { path: path.toString() }),
      );
    }
    return this.#state.provider(path);
  }

  async #mkdir(path: VfsPath): Promise<Result<void, DomainError>> {
    const scope = this.#scopeOf(path, true);
    return scope.ok ? this.#ensureFolder(path) : scope;
  }

  async #begin(
    path: VfsPath,
    mtimeMs: number | undefined,
  ): Promise<Result<OutputSink | undefined, DomainError>> {
    const scope = this.#scopeOf(path, false);
    if (!scope.ok) return scope;
    if (path.name === undefined) return err(outsideOutputs(path));
    const ref = stepRef(this.#index, scope.value);
    const output = new PluginOutput(this.#state, {
      index: this.#index,
      pluginId: this.#operation.pluginId,
      ref,
      path,
      mtimeMs,
    });
    const parent = path.parent();
    return output.begin(async () =>
      parent !== undefined && this.#kind === "directory" ? this.#ensureFolder(parent) : ok(),
    );
  }

  /**
   * The step ref segments of a path the plugin writes: below a directory output its relative
   * segments, a file output its name. Anything else is outside the declared outputs.
   */
  #scopeOf(path: VfsPath, folder: boolean): Result<readonly EntryName[], DomainError> {
    for (const output of this.#operation.declaredOutputs) {
      if (this.#kind === "file") {
        if (!folder && output.equals(path) && output.name !== undefined) return ok([output.name]);
        continue;
      }
      const relative = output.relativeSegments(path);
      if (relative !== undefined && (folder || relative.length > 0)) return ok(relative);
    }
    return err(outsideOutputs(path));
  }

  /** Creates `folder` and its missing parents up to (and including) its output. */
  async #ensureFolder(folder: VfsPath): Promise<Result<void, DomainError>> {
    if (this.#folders.has(folder.toString())) return ok();
    const parent = folder.parent();
    const isOutput = this.#operation.declaredOutputs.some((output) => output.equals(folder));
    if (!isOutput && parent !== undefined) {
      const above = await this.#ensureFolder(parent);
      if (!above.ok) return above;
    }
    const existing = await this.#state.stat(folder);
    if (existing.ok && existing.value.kind !== "directory") {
      return err(
        domainError("ALREADY_EXISTS", "A file is in the way of a folder", { path: folder.toString() }),
      );
    }
    if (!existing.ok) {
      if (existing.error.code !== "NOT_FOUND") return existing;
      // A folder the target cannot store fails before anything is written into it (G45).
      const named = this.#state.names.check(folder);
      if (!named.ok) return named;
      const provider = this.#state.provider(folder);
      if (!provider.ok) return provider;
      const made = await provider.value.mkdir(folder);
      if (!made.ok) return made;
      this.#created.push(folder);
    }
    this.#folders.add(folder.toString());
    return ok();
  }
}
