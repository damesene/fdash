import {
  API_PREFIX,
  API_VERSION,
  WsClientMessageSchema,
  type WsServerMessage,
  WsServerMessageSchema,
} from "@fdash-app/contracts";
import { clientMessagePart } from "../api-coverage/api-parts.ts";
import { awaited, used } from "../api-coverage/record.ts";
import type { TestedCore } from "./core.ts";

const PATIENCE_MS = 15_000;

/** A client of the event stream that keeps every message until a case asks for it. */
export class EventClient {
  readonly #socket: WebSocket;
  readonly #messages: WsServerMessage[] = [];
  readonly #changed = new Set<() => void>();
  #failure: Error | undefined;
  /** The close code, once the connection ended. */
  #closed: number | undefined;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      try {
        // Every message must be one of the contract.
        this.#messages.push(WsServerMessageSchema.parse(JSON.parse(String(event.data))));
      } catch (error) {
        this.#failure = error instanceof Error ? error : new Error(String(error));
      }
      this.#notify();
    });
    socket.addEventListener("close", (event) => {
      this.#closed = event.code;
      this.#notify();
    });
  }

  /** A connection that has said nothing yet. */
  static async connect(core: TestedCore): Promise<EventClient> {
    const socket = new WebSocket(`${core.origin.replace(/^http/, "ws")}${API_PREFIX}/events`);
    const client = new EventClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve());
      socket.addEventListener("error", () => reject(new Error("The event stream did not open")));
    });
    return client;
  }

  /** A connection that was welcomed. */
  static async welcomed(core: TestedCore): Promise<EventClient> {
    const client = await EventClient.connect(core);
    client.send({ type: "hello", apiVersion: API_VERSION });
    await client.next("welcome");
    return client;
  }

  send(message: unknown): void {
    const { data } = WsClientMessageSchema.safeParse(message);
    if (data !== undefined) used(clientMessagePart(data.type));
    this.sendText(JSON.stringify(message));
  }

  sendText(text: string): void {
    this.#socket.send(text);
  }

  /** Every message so far. */
  get messages(): readonly WsServerMessage[] {
    return this.#messages;
  }

  /** The first message of `type` that `matches`, when it comes. */
  async next<T extends WsServerMessage["type"]>(
    type: T,
    matches: (message: Extract<WsServerMessage, { type: T }>) => boolean = () => true,
  ): Promise<Extract<WsServerMessage, { type: T }>> {
    const isWanted = (message: WsServerMessage): message is Extract<WsServerMessage, { type: T }> =>
      message.type === type && matches(message as Extract<WsServerMessage, { type: T }>);
    const message = await this.#until(`a ${type} event`, () => this.#messages.find(isWanted));
    awaited(type);
    return message;
  }

  /** The code the core closes the connection with. */
  closed(): Promise<number> {
    return this.#until("the end of the connection", () => this.#closed);
  }

  close(): void {
    this.#socket.close();
  }

  #notify(): void {
    for (const changed of this.#changed) changed();
  }

  #until<T>(what: string, find: () => T | undefined): Promise<T> {
    return new Promise((resolve, reject) => {
      const end = (settle: () => void) => {
        clearTimeout(timer);
        this.#changed.delete(look);
        settle();
      };
      const look = () => {
        const found = find();
        const failure = this.#failure;
        if (failure !== undefined) end(() => reject(failure));
        else if (found !== undefined) end(() => resolve(found));
      };
      const timer = setTimeout(() => {
        const seen = this.#messages.map((message) => message.type).join(", ");
        end(() => reject(new Error(`${what} did not come; seen: ${seen}`)));
      }, PATIENCE_MS);
      this.#changed.add(look);
      look();
    });
  }
}
