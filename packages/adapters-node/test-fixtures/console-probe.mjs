// Fixture (Windows): reports the window of this process's console. PowerShell shares the console, so
// it can ask Windows for it.
import { execFileSync } from "node:child_process";
import { windowsSystemTool } from "../src/process/windows-system-tool.ts";

// `kind` tells a console host's own window from the stand-in ("PseudoConsoleWindow") a console has
// when Windows shows it in the Terminal app: that one is hidden although a window is open.
const script = `
$type = Add-Type -PassThru -Name Probe -Namespace Fdash -MemberDefinition '
  [DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassNameW(System.IntPtr window, System.Text.StringBuilder name, int length);'
$window = $type::GetConsoleWindow()
$name = New-Object System.Text.StringBuilder 100
$null = $type::GetClassNameW($window, $name, 100)
ConvertTo-Json -Compress @{ kind = $name.ToString(); visible = $type::IsWindowVisible($window) }`;
const powershell = windowsSystemTool("WindowsPowerShell", "v1.0", "powershell.exe");
const report = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", script], {
  encoding: "utf8",
  timeout: 15_000,
});
process.send(JSON.parse(report), () => process.disconnect());
