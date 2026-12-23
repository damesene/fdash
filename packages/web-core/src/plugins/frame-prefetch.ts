import { formatPathText, type VfsPathDto } from "@fdash-app/contracts";

/** A call's answer as far as a prefetch needs it: a value, or a failure (asked again later). */
type Answer = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

/**
 * An answer fdash asked the core for while a page's frame loads, before the page asked (m6-plan
 * item 17: the content URL; ADR-0034 viewer use: the rendition): `init` carries it when it came by
 * `ready`, else it answers the page's first call for the same file. Used once either way.
 */
export class Prefetched {
  /** The file's path, as text. */
  readonly #path: string;
  readonly #answer: Promise<Answer>;
  #settled: Answer | undefined;
  #used = false;

  constructor(path: VfsPathDto, answer: Promise<Answer>) {
    this.#path = formatPathText(path);
    this.#answer = answer;
    void answer.then((settled) => {
      this.#settled = settled;
    });
  }

  /** The answer's value when it came by now and succeeded; then it is used up. */
  takeSettled(): unknown {
    const settled = this.#settled;
    if (this.#used || settled === undefined || !settled.ok) return undefined;
    this.#used = true;
    return settled.value;
  }

  /**
   * The answer for a page's call about `path` while unused (waiting for it if need be), when it
   * succeeded and `fits` the call; `undefined` otherwise, and the caller asks the core.
   */
  async take(path: VfsPathDto, fits: (value: unknown) => boolean = () => true): Promise<unknown> {
    if (this.#used || this.#path !== formatPathText(path)) return undefined;
    this.#used = true;
    const answer = await this.#answer;
    return answer.ok && fits(answer.value) ? answer.value : undefined;
  }
}
