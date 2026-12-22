/**
 * The WASI imports of jco's bindings generator, itself a WebAssembly component (ADR-0037). It gets
 * the component's bytes and returns files, so it needs no filesystem, environment or clock: the
 * functions here answer "nothing there" and only stderr writes (a Rust panic message of the
 * generator) reach the process's stderr. jco's own WASI shims are not used: they start worker
 * threads, which the plugin process's permission model forbids.
 */

function unavailable(): never {
  throw new Error("The bindings generator has no WASI access");
}

class OutputStream {
  checkWrite(): bigint {
    return 65_536n;
  }

  write(contents: Uint8Array): void {
    process.stderr.write(contents);
  }

  blockingWriteAndFlush(contents: Uint8Array): void {
    process.stderr.write(contents);
  }

  flush(): void {
    // Written at once by write.
  }

  blockingFlush(): void {
    // Written at once by write.
  }

  subscribe(): never {
    return unavailable();
  }
}

class Unavailable {}

/** The import object for the generator's `instantiate`. */
export function bindgenWasiImports(): Record<string, Record<string, unknown>> {
  return {
    "wasi:cli/environment": { getEnvironment: () => [], getArguments: () => [], initialCwd: () => undefined },
    "wasi:cli/exit": { exit: unavailable },
    "wasi:cli/stderr": { getStderr: () => new OutputStream() },
    "wasi:cli/stdin": { getStdin: unavailable },
    "wasi:cli/stdout": { getStdout: () => new OutputStream() },
    "wasi:cli/terminal-input": { TerminalInput: Unavailable },
    "wasi:cli/terminal-output": { TerminalOutput: Unavailable },
    "wasi:cli/terminal-stderr": { getTerminalStderr: () => undefined },
    "wasi:cli/terminal-stdin": { getTerminalStdin: () => undefined },
    "wasi:cli/terminal-stdout": { getTerminalStdout: () => undefined },
    "wasi:filesystem/preopens": { getDirectories: () => [] },
    "wasi:filesystem/types": {
      Descriptor: Unavailable,
      DirectoryEntryStream: Unavailable,
      filesystemErrorCode: () => undefined,
    },
    "wasi:io/error": { Error: Unavailable },
    "wasi:io/streams": { InputStream: Unavailable, OutputStream },
    "wasi:random/random": {
      getRandomBytes: (length: bigint) => crypto.getRandomValues(new Uint8Array(Number(length))),
    },
  };
}
