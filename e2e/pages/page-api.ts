import type { FRAME_RPC, FrameRpcMethod, FrameToHost, HostToFrame } from "@fdash-app/contracts";
import { expect, type Locator, type Page } from "@playwright/test";

type Message<T extends HostToFrame["type"]> = Extract<HostToFrame, { type: T }>;
type Answer = Message<"rpc.result"> | Message<"rpc.error">;
/** What a call gives (`FRAME_RPC`), as the page gets it. */
type Result<M extends FrameRpcMethod> = (typeof FRAME_RPC)[M]["result"]["_output"];
/** A message of the page; its script adds the channel's token. */
type Sent = FrameToHost extends infer M ? (M extends { token: string } ? Omit<M, "token"> : never) : never;

/** What the script of the page offers a test (the e2e code has no DOM types). */
interface ApiElement {
  readonly ownerDocument: {
    readonly defaultView: {
      readonly pageApi: {
        readonly heard: readonly HostToFrame[];
        send(message: unknown): void;
        call(method: string, params: unknown): Promise<Answer>;
        read(url: string): Promise<{ status: number; type: string | null; text: string }>;
      };
    };
  };
}

/** The page of the test plugin `e2e-api`, in a viewer or a tab: it makes the calls the test tells it. */
export class PageApi {
  readonly #page: Page;
  /** What went between the page and fdash with success: `call stat`, `message init`, `page message key`. */
  readonly used = new Set<string>();

  constructor(page: Page) {
    this.#page = page;
  }

  /** The frame of the page, for a drag that ends on it. */
  get frame(): Locator {
    return this.#page.getByTestId("viewer-page").filter({ visible: true });
  }

  get #main(): Locator {
    return this.frame.contentFrame().getByRole("main", { name: "Page API" });
  }

  /** What fdash said when the page started. */
  async init(): Promise<Message<"init">> {
    const init = await this.hear("init");
    this.used.add("page message ready");
    return init;
  }

  /** The first message of `type` that `matches`, once the page has it. */
  async hear<T extends HostToFrame["type"]>(
    type: T,
    matches: (message: Message<T>) => boolean = () => true,
  ): Promise<Message<T>> {
    let found: Message<T> | undefined;
    await expect
      .poll(
        async () => {
          const messages = (await this.heard()).filter((message) => message.type === type);
          found = (messages as Message<T>[]).find(matches);
          return found !== undefined;
        },
        { message: `The page gets no such ${type}` },
      )
      .toBe(true);
    if (found === undefined) throw new Error(`The page gets no such ${type}`);
    this.used.add(`message ${type}`);
    return found;
  }

  /** Every message the page got since it was loaded. */
  heard(): Promise<readonly HostToFrame[]> {
    return this.#main.evaluate((main: ApiElement) => main.ownerDocument.defaultView.pageApi.heard);
  }

  /** The result of a call, which must succeed. */
  async call<M extends FrameRpcMethod>(method: M, params: unknown): Promise<Result<M>> {
    const answer = await this.#answer(method, params);
    expect(answer, method).toMatchObject({ type: "rpc.result" });
    this.used.add(`call ${method}`);
    return (answer as Message<"rpc.result">).result as Result<M>;
  }

  /** The code a call is refused with. */
  async refused(method: FrameRpcMethod, params: unknown): Promise<string> {
    const answer = await this.#answer(method, params);
    return answer.type === "rpc.error" ? answer.error.code : "not refused";
  }

  async #answer(method: FrameRpcMethod, params: unknown): Promise<Answer> {
    const answer = await this.#main.evaluate(
      (main: ApiElement, call) => main.ownerDocument.defaultView.pageApi.call(call.method, call.params),
      { method, params },
    );
    this.used.add("page message rpc.call");
    return answer;
  }

  /** The page sends a message that is no call. */
  async send(message: Sent): Promise<void> {
    await this.#main.evaluate(
      (main: ApiElement, sent) => main.ownerDocument.defaultView.pageApi.send(sent),
      message as unknown,
    );
    this.used.add(`page message ${message.type}`);
  }

  /** The page fetches an address that a call gave it. */
  read(url: string): Promise<{ status: number; type: string | null; text: string }> {
    return this.#main.evaluate(
      (main: ApiElement, address) => main.ownerDocument.defaultView.pageApi.read(address),
      url,
    );
  }

  /** The user goes into the page. */
  async focus(): Promise<void> {
    await this.#main.click();
  }

  /** The last button of the page's header has the focus, where the page hands it. */
  async expectFocusLeft(): Promise<void> {
    await expect(
      this.#page.getByRole("button", { name: /^(?:Move to a new window|Close page)$/ }),
    ).toBeFocused();
  }
}
