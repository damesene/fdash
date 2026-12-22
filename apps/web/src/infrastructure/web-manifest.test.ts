import { ENABLED_MODULES } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { generateWebManifest } from "./web-manifest.ts";

const SHARE_TARGET = {
  share_target: {
    action: "/share-target",
    method: "POST",
    enctype: "multipart/form-data",
    params: { files: [{ name: "files", accept: ["*/*"] }] },
  },
};

describe("the generated web app manifest (brief 11.9, OQ-9)", () => {
  it("offers fdash as a share target, and builds the worker's share route, while a module adds one", () => {
    const generated = generateWebManifest(SHARE_TARGET);
    const manifest = JSON.parse(generated.text) as Record<string, unknown>;
    expect(manifest).toMatchObject({ name: "fdash", start_url: "/", scope: "/", display: "standalone" });
    expect(manifest.share_target).toEqual(SHARE_TARGET.share_target);
    expect(generated.shareTarget).toEqual({ path: "/share-target", filesField: "files" });
  });

  it("offers no share target, and the worker no share route, while no module adds one", () => {
    const generated = generateWebManifest({});
    const manifest = JSON.parse(generated.text) as Record<string, unknown>;
    expect(manifest).toMatchObject({ name: "fdash", display_override: ["window-controls-overlay"] });
    expect(manifest).not.toHaveProperty("share_target");
    expect(generated.shareTarget).toBeNull();
  });

  it("keeps the app's icons in both cases", () => {
    for (const members of [SHARE_TARGET, {}]) {
      const manifest = JSON.parse(generateWebManifest(members).text) as { icons: { sizes: string }[] };
      expect(manifest.icons.map((icon) => icon.sizes)).toEqual(
        expect.arrayContaining(["192x192", "512x512"]),
      );
    }
  });

  it("takes the members of the modules switched on in the registry by default", () => {
    expect(generateWebManifest()).toEqual(generateWebManifest(ENABLED_MODULES.webManifest));
  });
});
