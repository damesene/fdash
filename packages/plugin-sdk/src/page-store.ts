import {
  checkPageData,
  type FRAME_CALL_CAPABILITIES,
  type FrameRpcMethod,
  type JsonValue,
} from "@fdash-app/contracts";
import { FrameCallError, type PageStore, type Params, type Result } from "./page-api.ts";

type Call = <M extends FrameRpcMethod>(method: M, params: Params<M>) => Promise<Result<M>>;

/** `page.kv`: the store of the page's plugin. `offered` throws for a call this fdash does not have. */
export function pageStore(
  call: Call,
  offered: (method: keyof typeof FRAME_CALL_CAPABILITIES) => void,
): PageStore {
  return {
    get: async (key) => {
      offered("kv.get");
      // JSON, as fdash read it from the store.
      return (await call("kv.get", { key })).value as JsonValue | undefined;
    },
    set: async (key, value) => {
      offered("kv.set");
      const checked = checkPageData(value);
      if (!checked.ok) throw new FrameCallError({ code: "VALIDATION_ERROR", message: checked.problem });
      await call("kv.set", { key, value: checked.value });
    },
    delete: async (key) => {
      offered("kv.delete");
      await call("kv.delete", { key });
    },
    list: async (prefix) => {
      offered("kv.list");
      return (await call("kv.list", prefix === undefined ? {} : { prefix })).keys;
    },
  };
}
