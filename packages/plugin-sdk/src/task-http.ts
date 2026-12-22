import type { PluginModule, pluginRuntime } from "@fdash-app/contracts";
import { readIn } from "./streams.ts";
import { concatBytes, utf8Text } from "./utf8.ts";

type Host = Parameters<PluginModule["create"]>[0];

/** An HTTP request of a task (brief 8.5 `t.http`). */
export interface TaskHttpRequest {
  /** Default `GET`. */
  readonly method?: string;
  readonly url: string;
  readonly headers?: readonly pluginRuntime.HttpHeader[];
  /** A text body (JSON, a form). */
  readonly body?: string;
  /** Default 30 s; fdash cuts a longer one to 120 s. */
  readonly timeoutMs?: number;
}

export interface TaskHttpResponse {
  readonly status: number;
  readonly headers: readonly pluginRuntime.HttpHeader[];
  /** The first header of that name (case-insensitive). */
  header(name: string): string | undefined;
  /** The body as it arrives; read it once, with one of `body`, `bytes`, `text` or `json`. */
  body(): AsyncIterable<Uint8Array>;
  bytes(): Promise<Uint8Array>;
  /** The body as UTF-8 text. */
  text(): Promise<string>;
  json(): Promise<unknown>;
}

/**
 * HTTP for tasks, limited to the manifest's `permissions.network` hosts (brief 8.8): fdash makes
 * the request (the plugin's process has no network) and refuses other hosts with
 * `permissionDenied`. The plugin requires or uses the capability `http.fetch`.
 */
export interface TaskHttp {
  fetch(request: TaskHttpRequest): Promise<TaskHttpResponse>;
}

export function httpOf(host: Host, call: number): TaskHttp {
  return {
    async fetch(request) {
      const response = await host.http.fetch(call, {
        method: request.method ?? "GET",
        url: request.url,
        headers: [...(request.headers ?? [])],
        ...(request.body === undefined ? {} : { body: { tag: "text", val: request.body } }),
        ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
      });
      const body = () => readIn(host, response.body);
      const bytes = async () => {
        const chunks: Uint8Array[] = [];
        for await (const chunk of body()) chunks.push(chunk);
        return concatBytes(chunks);
      };
      return {
        status: response.status,
        headers: response.headers,
        header: (name) =>
          response.headers.find((header) => header.name.toLowerCase() === name.toLowerCase())?.value,
        body,
        bytes,
        text: async () => utf8Text(await bytes()),
        json: async () => JSON.parse(utf8Text(await bytes())) as unknown,
      };
    },
  };
}
