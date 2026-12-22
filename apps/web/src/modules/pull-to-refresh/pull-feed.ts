import { type GestureEnd, type GestureState, type PullProgress, pullProgress } from "@fdash-app/web-core";

/** Who follows the pull: the spinner drawn over the shown list. */
export interface PullListener {
  readonly onPull: (pull: PullProgress | null) => void;
  readonly onRefresh: () => void;
}

/**
 * Turns the shown list's gestures (the shell's `listGesture` feed) into the pull the spinner
 * draws: where it is, and a refresh when a pull is released past the threshold. The spinner
 * listens while it is drawn; the shell renders nothing again for a pull.
 */
export class PullFeed {
  #listener: PullListener | null = null;
  #pull: PullProgress | null = null;

  listen(listener: PullListener): () => void {
    this.#listener = listener;
    return () => {
      if (this.#listener === listener) this.#listener = null;
    };
  }

  move(state: GestureState | null): void {
    const next = state === null ? null : pullProgress(state);
    const pull = this.#pull;
    if (next === pull || (next !== null && pull !== null && next.offset === pull.offset)) return;
    this.#pull = next;
    this.#listener?.onPull(next);
  }

  end(kind: GestureEnd): void {
    if (kind === "refresh") this.#listener?.onRefresh();
  }
}
