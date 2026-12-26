import type { ScreenPicture } from "@fdash-app/contracts";
import type { PictureSource } from "@fdash-app/ui-kit";
import type { ScreenOption } from "@fdash-app/web-core";
import { useCallback, useState, useSyncExternalStore } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { KeptPictures } from "./kept-pictures.ts";

/** Where the pictures of a screen come from: the files of the plugin, or what it stored for the user. */
export function useScreenPictures({
  pluginId,
  pluginVersion,
}: ScreenOption): (picture: ScreenPicture) => PictureSource {
  const client = useCoreClient();
  const [kept] = useState(
    () =>
      new KeptPictures(async (key) => {
        const read = await client.getPluginData({ params: { id: pluginId }, query: { key } });
        if (!read.ok) return read.error.kind === "api" ? null : undefined;
        const { value } = read.value;
        // Never an address of the web: fdash asks nobody for a picture because a plugin says so.
        return typeof value === "string" && value.startsWith("data:image/") ? value : null;
      }),
  );
  useSyncExternalStore(kept.subscribe, kept.version);
  return useCallback(
    (picture) => {
      if (picture.from === "kv") return kept.get(picture.key);
      const urlOf = (path: string) => client.pluginAssetUrl(pluginId, pluginVersion, `assets/${path}`);
      const { path, dark } = picture;
      return { url: urlOf(path), ...(dark === undefined ? {} : { darkUrl: urlOf(dark) }) };
    },
    [client, kept, pluginId, pluginVersion],
  );
}
