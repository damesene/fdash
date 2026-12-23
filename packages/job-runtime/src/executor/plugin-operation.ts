import { type ByteSource, ByteSourceError, type VfsProvider } from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  err,
  ok,
  type Result,
  type StepRef,
  stepIntent,
  stepLanded,
  stepRef,
  type VfsPath,
} from "@fdash-app/domain";
import { counted } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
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

/** An output file about to be written. */
interface StartedOutput {
  readonly ref: StepRef;
  readonly seq: number;
  readonly partial?: VfsPath;
  /** The file as it will be, without its size. */
  readonly source: Entry;
  readonly to: VfsPath;
  readonly overwrite: boolean;
  readonly existing: Entry | undefined;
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
    const state = this.#state;
    const scope = this.#scopeOf(path, false);
    if (!scope.ok) return scope;
    const ref = stepRef(this.#index, scope.value);
    const recorded = await this.#recorded(ref);
    if (recorded !== undefined) {
      if (recorded === "skipped") state.itemsSkipped += 1;
      state.progress.addItems(1);
      return ok(undefined);
    }
    const parent = path.parent();
    if (parent !== undefined && this.#kind === "directory") {
      const made = await this.#ensureFolder(parent);
      if (!made.ok) return made;
    }
    if (path.name === undefined) return err(outside(path));
    // A file name the target cannot store is asked about before its bytes come (G45).
    const named = await state.names.decide(path, path);
    if (!named.ok) return named;
    const target = named.value.action === "write" ? named.value.to : undefined;
    const name = target?.name;
    if (target === undefined || name === undefined) {
      const { seq } = state.startStep(ref, path);
      state.finishStep(seq, this.#index, ref, "skipped", { target: path });
      state.progress.addItems(1);
      return ok(undefined);
    }
    const source: Entry = {
      path: target,
      name,
      kind: "file",
      // Set on the file too, so a resumed job recognises it.
      mtimeMs: Math.floor(mtimeMs ?? state.input.clock.now()),
      isHidden: false,
    };
    const decision = await state.conflicts.decide(source, target, "content");
    if (!decision.ok) return decision;
    if (decision.value.action === "skip") {
      const { seq } = state.startStep(ref, path);
      state.finishStep(seq, this.#index, ref, "skipped", { target });
      state.progress.addItems(1);
      return ok(undefined);
    }
    const { to, overwrite, existing } = decision.value;
    const started = state.startStep(ref, path, to);
    return ok((data) => this.#write({ ref, ...started, source, to, overwrite, existing }, data));
  }

  /** How an earlier attempt ended this output, also when it could not report it any more. */
  async #recorded(ref: StepRef): Promise<"done" | "skipped" | undefined> {
    const recorded = this.#state.recorded(ref);
    if (recorded?.status !== "started") return recorded?.status;
    const written = await this.#state.stat(recorded.target);
    return written.ok && stepLanded(recorded.intent, written.value, undefined) ? "done" : undefined;
  }

  async #write(
    { ref, seq, partial, source, to, overwrite, existing }: StartedOutput,
    data: Parameters<OutputSink>[0],
  ): Promise<Result<void, DomainError>> {
    const state = this.#state;
    const provider = state.provider(to);
    const fail = (error: DomainError): Result<void, DomainError> => {
      state.failStep(seq, this.#index, ref, error, { target: to });
      return err(error);
    };
    if (!provider.ok) return fail(provider.error);
    if (partial === undefined) return fail(outside(to));
    let bytes = 0;
    await provider.value.remove(partial, { recursive: false });
    const written = await provider.value.write(
      partial,
      counted(failingAsPluginError(data, this.#operation.pluginId), state.input.signal, (count) => {
        bytes += count;
        state.progress.addBytes(count);
      }),
      { overwrite: false, signal: state.input.signal, mtimeMs: source.mtimeMs },
    );
    if (written.ok) {
      // Recorded only now, when the size is known: nothing is at the target before the rename.
      const intent = stepIntent({ ...source, size: bytes }, existing);
      await state.intend([{ operationIndex: this.#index, ref, source: source.path, target: to, intent }]);
    }
    const ready = written.ok ? state.checkCancelled() : written;
    const renamed = ready.ok ? await provider.value.rename(partial, to, { overwrite }) : ready;
    if (!renamed.ok) {
      await provider.value.remove(partial, { recursive: false });
      return fail(renamed.error);
    }
    state.finishStep(seq, this.#index, ref, "done", { target: to }, bytes);
    state.progress.addItems(1);
    return ok();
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
    return err(outside(path));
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

/** Bytes whose failure is the plugin's: any error ends the file as a `PLUGIN_ERROR`. */
async function* failingAsPluginError(data: ByteSource, pluginId: string): ByteSource {
  try {
    yield* data;
  } catch (error) {
    if (error instanceof ByteSourceError) throw error;
    throw new ByteSourceError(
      domainError("PLUGIN_ERROR", "The plugin failed while writing the file", {
        pluginId,
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

function outside(path: VfsPath): DomainError {
  return domainError("PERMISSION_DENIED", "The operation may write only its declared outputs", {
    path: path.toString(),
  });
}
