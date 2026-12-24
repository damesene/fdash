// Fixture (Windows): reports the window of this process's console. It asks Windows itself through
// node:ffi: starting PowerShell for it took too long on a busy CI runner.
import { dlopen } from "node:ffi";
import { sendLast } from "./parent-link.mjs";

const { functions: kernel32 } = dlopen("kernel32.dll", {
  GetConsoleWindow: { return: "pointer", arguments: [] },
});
const { functions: user32 } = dlopen("user32.dll", {
  IsWindowVisible: { return: "int32", arguments: ["pointer"] },
  GetClassNameW: { return: "int32", arguments: ["pointer", "buffer", "int32"] },
});

const window = kernel32.GetConsoleWindow();
const name = Buffer.alloc(200);
const length = user32.GetClassNameW(window, name, name.length / 2);
// `kind` tells a console host's own window from the stand-in ("PseudoConsoleWindow") a console has
// when Windows shows it in the Terminal app: that one is hidden although a window is open.
const report = {
  kind: name.toString("utf16le", 0, length * 2),
  visible: user32.IsWindowVisible(window) !== 0,
};
sendLast(report);
