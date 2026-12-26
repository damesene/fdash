/** A key press as the page sees it; a DOM `KeyboardEvent` has these fields. */
export interface FrameKeyEvent {
  readonly code: string;
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  preventDefault(): void;
}

/** Something dragged over the page; a DOM `DragEvent` has these fields. */
export interface FrameDragEvent {
  readonly defaultPrevented: boolean;
  readonly dataTransfer: { readonly types: readonly string[]; dropEffect: string } | null;
  preventDefault(): void;
}

/** A message event as the page sees it; a DOM `MessageEvent` has these fields. */
export interface FrameMessageEvent {
  readonly data: unknown;
  readonly source: unknown;
}

/** An answer read as it comes; a DOM `Response` has these fields. */
interface FrameAnswer {
  readonly status: number;
  readonly ok: boolean;
  readonly body: {
    getReader(): {
      read(): Promise<{ readonly done: boolean; readonly value?: unknown }>;
      cancel(): Promise<void>;
    };
  } | null;
  json(): Promise<unknown>;
}

/**
 * What the SDK needs of the page's window (pass `window`): its parent to post to, its events and
 * its root element for the theme. Typed structurally, so the SDK needs no DOM types.
 */
export interface FrameWindow {
  readonly parent: unknown;
  addEventListener(type: "message", listener: (event: FrameMessageEvent) => void): void;
  addEventListener(type: "keydown", listener: (event: FrameKeyEvent) => void, capture: boolean): void;
  addEventListener(type: "pagehide" | "visibilitychange", listener: () => void): void;
  addEventListener(type: "dragover" | "drop", listener: (event: FrameDragEvent) => void): void;
  readonly document: {
    readonly documentElement: { readonly style: { setProperty(name: string, value: string): void } };
  };
  /**
   * Timers, for the time limit of a call (a browser window has them); without them a call waits
   * for its answer however long it takes.
   */
  readonly setTimeout?: (handler: () => void, ms: number) => unknown;
  readonly clearTimeout?: (timer: never) => void;
  /** For `page.text` (a browser window has both). */
  readonly fetch?: (url: string, init: { readonly signal?: never }) => Promise<FrameAnswer>;
  readonly TextDecoder?: new () => { decode(bytes?: never, options?: { readonly stream?: boolean }): string };
}
