import type { App, Session } from "electron";
import { permissionGranted } from "./permission-policy.ts";

/**
 * Installs the permission policy (`permission-policy.ts`, M6-6) on the session of the app's
 * windows: every permission request and check is decided by it, every device chooser (HID,
 * serial, USB) is refused, and no page may attach a `<webview>`.
 */
export function installPermissionPolicy(app: App, session: Session): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(
      permissionGranted({
        permission,
        requestingUrl: details.requestingUrl,
        isMainFrame: details.isMainFrame,
      }),
    );
  });
  session.setPermissionCheckHandler((_contents, permission, _origin, details) =>
    permissionGranted({
      permission,
      requestingUrl: details.requestingUrl ?? "",
      isMainFrame: details.isMainFrame,
    }),
  );
  session.setDevicePermissionHandler(() => false);
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });
}
