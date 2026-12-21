import { afterAll, vi } from "vitest";

/** The parts of a simulated DOM the guard looks at; the node suites have none. */
interface SharedDom {
  readonly document?: { readonly body: { readonly childElementCount: number } };
  readonly localStorage?: { clear(): void };
  readonly sessionStorage?: { clear(): void };
}

/**
 * Setup file of the suites that run without per-file isolation (`isolate: false` in
 * `test-suites.ts`): test files of one worker share modules and the simulated DOM. A file must
 * leave nothing behind, so the next file starts as if it were alone. Mocks, stubbed globals and
 * environment variables are restored by the Vitest config (`restoreMocks`, `unstubGlobals`,
 * `unstubEnvs`); this file restores timers and storage and fails a file that leaves rendered
 * elements in the document (unmount them with `cleanup` from Testing Library).
 */
afterAll(() => {
  vi.useRealTimers();
  const dom = globalThis as SharedDom;
  dom.localStorage?.clear();
  dom.sessionStorage?.clear();
  const left = dom.document?.body.childElementCount ?? 0;
  if (left > 0) {
    throw new Error(
      `The test file left ${left} element(s) in document.body; call cleanup() after each test.`,
    );
  }
});
