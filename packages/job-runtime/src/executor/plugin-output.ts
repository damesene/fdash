import { type ByteSource, ByteSourceError } from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  type Entry,
  err,
  ok,
  type Result,
  type StepRef,
  stepIntent,
  stepLanded,
  type VfsPath,
} from "@fdash-app/domain";
import { counted } from "./byte-sources.ts";
import type { ExecutionState } from "./execution-state.ts";
import { sameContents } from "./same-contents.ts";
import type { OutputSink } from "./types.ts";

/** One file a plugin operation writes: a step of its own. */
export interface PluginOutputStep {
  readonly index: number;
  readonly pluginId: string;
  readonly ref: StepRef;
  /** The path the plugin named. */
  readonly path: VfsPath;
  /** The time the plugin gives the file. */
  readonly mtimeMs: number | undefined;
}

/** Not written: by the user's choice (`skipped`), or because what it would replace must stay (`kept`). */
type Skip = "skipped" | "kept";

/** Where the file goes and what it replaces there. */
interface Place {
  /** The file as it will be, without its size. */
  readonly source: Entry;
  readonly to: VfsPath;
  readonly overwrite: boolean;
  readonly existing: Entry | undefined;
}

/**
 * Writes one output file of a plugin operation through a partial file next to its target, with the
 * plan's conflict policy. When an earlier attempt was about to put it in place and could not report
 * that, what stands there and looks like it is only `claimed`: the plugin writes the output again, and
 * the item counts as done when both hold the same. Otherwise it is an existing item for the policy.
 */
export class PluginOutput {
  readonly #state: ExecutionState;
  readonly #step: PluginOutputStep;

  constructor(state: ExecutionState, step: PluginOutputStep) {
    this.#state = state;
    this.#step = step;
  }

  /** Decides before any byte comes; `undefined` when the plugin need not write it. */
  async begin(
    makeFolder: () => Promise<Result<void, DomainError>>,
  ): Promise<Result<OutputSink | undefined, DomainError>> {
    const state = this.#state;
    const { ref, path } = this.#step;
    const recorded = state.recorded(ref);
    if (recorded?.status === "done" || recorded?.status === "skipped") {
      if (recorded.status === "skipped") state.itemsSkipped += 1;
      state.progress.addItems(1);
      return ok(undefined);
    }
    const made = await makeFolder();
    if (!made.ok) return made;
    if (recorded !== undefined) {
      const found = await state.stat(recorded.target);
      if (found.ok && stepLanded(recorded.intent, found.value, undefined)) {
        const claimed = found.value;
        const { seq, partial } = state.startStep(ref, path, claimed.path);
        return ok((data) =>
          this.#write(seq, partial, claimed.path, data, (written) => this.#compare(claimed, written)),
        );
      }
    }
    const placed = await this.#place();
    if (!placed.ok) return placed;
    if (typeof placed.value === "string") {
      this.#skip(state.startStep(ref, path).seq, placed.value);
      return ok(undefined);
    }
    const { to } = placed.value;
    const { seq, partial } = state.startStep(ref, path, to);
    return ok((data) => this.#write(seq, partial, to, data, async () => placed));
  }

  /** The name the target can store (G45) and what happens to an item that has it. */
  async #place(): Promise<Result<Place | Skip, DomainError>> {
    const { path } = this.#step;
    const named = await this.#state.names.decide(path, path);
    if (!named.ok) return named;
    if (named.value.action === "skip") return ok("skipped");
    const target = named.value.to;
    if (target.name === undefined) return err(outsideOutputs(path));
    const source: Entry = {
      path: target,
      name: target.name,
      kind: "file",
      mtimeMs: this.#timeOfFile(),
      isHidden: false,
    };
    const decision = await this.#state.conflicts.decide(source, target, "content");
    if (!decision.ok) return decision;
    if (decision.value.action === "skip") return ok(decision.value.end);
    const { to, overwrite, existing } = decision.value;
    return ok({ source, to, overwrite, existing });
  }

  /** Set on the file and recorded, so a resumed job recognises it. */
  #timeOfFile(): number {
    return Math.floor(this.#step.mtimeMs ?? this.#state.input.clock.now());
  }

  /** `there` when the claimed item is the output, else where the output goes now. */
  async #compare(
    claimed: Entry,
    written: { readonly path: VfsPath; readonly size: number },
  ): Promise<Result<Place | Skip | "there", DomainError>> {
    const compared = await sameContents(this.#state, { ...claimed, ...written }, claimed);
    if (!compared.ok) return compared;
    return compared.value.same ? ok("there") : this.#place();
  }

  /** Writes the bytes next to `target`; then `placeOf` says where the file goes. */
  async #write(
    seq: number,
    partial: VfsPath | undefined,
    target: VfsPath,
    data: ByteSource,
    placeOf: (written: {
      readonly path: VfsPath;
      readonly size: number;
    }) => Promise<Result<Place | Skip | "there", DomainError>>,
  ): Promise<Result<void, DomainError>> {
    const state = this.#state;
    const { index, ref, pluginId } = this.#step;
    const provider = state.provider(target);
    const fail = (error: DomainError): Result<void, DomainError> => {
      state.failStep(seq, index, ref, error, { target });
      return err(error);
    };
    if (!provider.ok) return fail(provider.error);
    if (partial === undefined) return fail(outsideOutputs(target));
    const drop = () => provider.value.remove(partial, { recursive: false });
    let bytes = 0;
    await drop();
    const written = await provider.value.write(
      partial,
      counted(failingAsPluginError(data, pluginId), state.input.signal, (count) => {
        bytes += count;
        state.progress.addBytes(count);
      }),
      { overwrite: false, signal: state.input.signal, mtimeMs: this.#timeOfFile() },
    );
    const placed = written.ok ? await placeOf({ path: partial, size: bytes }) : written;
    if (!placed.ok) {
      await drop();
      return fail(placed.error);
    }
    if (typeof placed.value === "string") {
      await drop();
      if (placed.value === "there") this.#done(seq, target, bytes);
      else this.#skip(seq, placed.value);
      return ok();
    }
    const { source, to, overwrite, existing } = placed.value;
    // Recorded only now, when the size is known: nothing is at the target before the rename.
    const intent = stepIntent({ ...source, size: bytes }, existing, state.now());
    await state.intend([{ operationIndex: index, ref, source: source.path, target: to, intent }]);
    const ready = state.checkCancelled();
    const renamed = ready.ok ? await provider.value.rename(partial, to, { overwrite }) : ready;
    if (!renamed.ok) {
      await drop();
      return fail(renamed.error);
    }
    this.#done(seq, to, bytes);
    return ok();
  }

  #done(seq: number, target: VfsPath, bytes: number): void {
    this.#state.finishStep(seq, this.#step.index, this.#step.ref, "done", { target }, bytes);
    this.#state.progress.addItems(1);
  }

  #skip(seq: number, end: Skip): void {
    this.#state.finishStep(seq, this.#step.index, this.#step.ref, end, { target: this.#step.path });
    this.#state.progress.addItems(1);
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

export function outsideOutputs(path: VfsPath): DomainError {
  return domainError("PERMISSION_DENIED", "The operation may write only its declared outputs", {
    path: path.toString(),
  });
}
