import { describe, expect, it } from "vitest";
import { DesktopLog, errorFields } from "./desktop-log.ts";
import { exitCodeText, failureDetail } from "./failure-report.ts";

function recordingLog(): { readonly log: DesktopLog; readonly lines: string[] } {
  const lines: string[] = [];
  return {
    log: new DesktopLog({ sink: { write: (line) => lines.push(line) }, now: () => 1000, pid: 7 }),
    lines,
  };
}

describe("DesktopLog", () => {
  it("writes the main process's entries in pino's shape", () => {
    const { log, lines } = recordingLog();
    log.warn("Something", { exitCode: "1" });
    expect(lines.map((line): unknown => JSON.parse(line))).toEqual([
      { level: 40, time: 1000, pid: 7, name: "fdash-desktop", exitCode: "1", msg: "Something" },
    ]);
  });

  it.each(["stdout", "stderr"] as const)(
    "keeps the core's own entries on %s and remembers its errors",
    (stream) => {
      const { log, lines } = recordingLog();
      const info = JSON.stringify({ level: 30, time: 1, name: "fdash", msg: "started" });
      const failure = JSON.stringify({
        level: 50,
        time: 2,
        name: "fdash",
        msg: "Shutdown failed",
        error: "EBUSY",
      });
      log.coreLine(stream, info);
      log.coreLine(stream, failure);
      expect(lines).toEqual([info, failure]);
      expect(log.coreErrors()).toEqual(["Shutdown failed: EBUSY"]);
    },
  );

  it("wraps the core's other output in entries; stderr counts as errors", () => {
    const { log, lines } = recordingLog();
    log.coreLine("stdout", "plain text");
    log.coreLine("stderr", "Error: Cannot find module 'x'");
    log.coreLine("stdout", "{not json");
    expect(lines.map((line): unknown => JSON.parse(line))).toEqual([
      { level: 30, time: 1000, pid: 7, name: "fdash-core", stream: "stdout", msg: "plain text" },
      {
        level: 50,
        time: 1000,
        pid: 7,
        name: "fdash-core",
        stream: "stderr",
        msg: "Error: Cannot find module 'x'",
      },
      { level: 30, time: 1000, pid: 7, name: "fdash-core", stream: "stdout", msg: "{not json" },
    ]);
    expect(log.coreErrors()).toEqual(["Error: Cannot find module 'x'"]);
  });

  it("logs Chromium's diagnostics as warnings, not as the core's errors", () => {
    const { log, lines } = recordingLog();
    const chromium = "[3472324:1223/171005.006995:ERROR:dbus/bus.cc:405] Failed to connect to the bus";
    log.coreLine("stderr", chromium);
    expect(lines.map((line): unknown => JSON.parse(line))).toEqual([
      {
        level: 40,
        time: 1000,
        pid: 7,
        name: "fdash-core",
        stream: "stderr",
        source: "chromium",
        msg: chromium,
      },
    ]);
    expect(log.coreErrors()).toEqual([]);
  });

  it("forgets a previous core's errors when a new one starts", () => {
    const { log } = recordingLog();
    log.coreLine("stderr", "old");
    log.coreStarted();
    log.coreLine("stderr", "new");
    expect(log.coreErrors()).toEqual(["new"]);
  });

  it("cuts very long lines", () => {
    const { log, lines } = recordingLog();
    log.coreLine("stderr", "x".repeat(20_000));
    const entry = JSON.parse(lines[0] ?? "{}") as { msg: string };
    expect(entry.msg.length).toBeLessThan(9_000);
  });

  it("turns errors into fields", () => {
    expect(errorFields("plain")).toEqual({ error: "plain" });
    const fields = errorFields(new Error("boom"));
    expect(fields.error).toBe("boom");
    expect(String(fields.stack)).toContain("boom");
  });
});

describe("failure report", () => {
  it("shows Windows crash codes in hexadecimal", () => {
    expect(exitCodeText(1)).toBe("1");
    expect(exitCodeText(3221225477)).toBe("3221225477 (0xC0000005)");
    expect(exitCodeText(-1073741819)).toBe("-1073741819 (0xC0000005)");
  });

  it("names the log file and lists the latest errors", () => {
    expect(failureDetail({ message: "m", logFile: "C:\\logs\\fdash.log", errorLines: ["a", "b"] })).toBe(
      "Last errors:\na\nb\n\nThe full log is in C:\\logs\\fdash.log",
    );
    expect(failureDetail({ message: "m", logFile: "/l/fdash.log", errorLines: [] })).toBe(
      "The full log is in /l/fdash.log",
    );
  });
});
