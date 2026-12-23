import type { PluginDto } from "@fdash-app/contracts";
import {
  ContentTypes,
  type CoreClient,
  coreProbe,
  type ProbedFile,
  type ProbeLook,
} from "@fdash-app/web-core";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { usePluginList } from "./use-plugin-list.ts";

const NO_PLUGINS: readonly PluginDto[] = [];
const stores = new WeakMap<CoreClient, ContentTypes>();

/**
 * The content probe's answers (web-core `ContentTypes`, ADR-0034), one store per core client, so
 * the list's rows, opening a file and Info share what the core found, per file revision. Renders
 * again when an answer arrives; follows the enabled plugins (their rules decide).
 */
export function useContentTypes(): ContentTypes {
  const client = useCoreClient();
  const plugins = usePluginList().data;
  let store = stores.get(client);
  if (store === undefined) {
    store = new ContentTypes(coreProbe(client));
    stores.set(client, store);
  }
  const types = store;
  // Before the plugins are known nothing is asked: answers would be for no rules.
  if (plugins !== undefined) types.setPlugins(plugins);
  useSyncExternalStore(
    (listener) => types.subscribe(listener),
    () => types.version(),
  );
  return types;
}

/**
 * One file's content type as opening it and Info look (`open`: a wrong extension is found):
 * asked when the file is given, `undefined` while unknown; `null` for none.
 */
export function useContentTypeOf(
  file: ProbedFile | undefined,
  look: ProbeLook = "open",
): string | null | undefined {
  const types = useContentTypes();
  const plugins = usePluginList().data ?? NO_PLUGINS;
  const [, setAsked] = useState(0);
  const known = file === undefined ? undefined : types.known(file, look);
  useEffect(() => {
    if (file === undefined || known !== undefined || plugins.length === 0) return;
    void types.request([file], look).then(() => setAsked((count) => count + 1));
  }, [file, known, look, types, plugins]);
  return known;
}
