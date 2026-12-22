import type { CoreModule } from "../core-module.ts";

/**
 * The manifest's `share_target` (brief 11.9): other apps (Android's share sheet) post the files
 * they share to `action` as the multipart field `files`. The service worker receives them there;
 * it is built with the route this member names, and without one when the module is off.
 */
const SHARE_TARGET_MANIFEST = {
  action: "/share-target",
  method: "POST",
  enctype: "multipart/form-data",
  params: { files: [{ name: "files", accept: ["*/*"] }] },
};

/** The share target's web-core half: it only offers fdash as a share target in the manifest. */
export const SHARE_TARGET_MODULE: CoreModule = {
  id: "share-target",
  webManifest: { share_target: SHARE_TARGET_MANIFEST },
};
