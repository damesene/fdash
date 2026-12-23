# M6 performance

## Desktop

The desktop app (`desktop-v0.1.0`, Electron 46.0.0-beta.7, core in a utility process, IPC
transport; docs/architecture.md "Desktop app") measured on 2026-12-23 with
`xvfb-run -a node tooling/startup/measure-desktop.mjs 5`: the 3-core development machine, Linux,
X11 under Xvfb without a window manager, `--no-sandbox`, load average about 4 from other work.
Each run starts with a fresh data folder (first start: SQLite and state files created), two roots
(`big`: 10,000 empty files; `work`). Times from spawning Electron; medians of 5 runs.

| Measure                                                         | Repository build                       | Packaged (`linux-unpacked`)            |
| --------------------------------------------------------------- | -------------------------------------- | -------------------------------------- |
| First window                                                    | 778 ms                                 | 794 ms                                 |
| Roots list shown (core started, page connected over IPC)        | 1064 ms                                | 1062 ms                                |
| First rows of the 10,000-entry folder (opened via the path bar) | 1655 ms (1792, 1600, 1655, 1633, 1698) | 1664 ms (1656, 1664, 1670, 1616, 1735) |
| PSS of all processes, 3 s after the listing                     | 418 MB                                 | 422 MB                                 |
| RSS of all processes                                            | 742 MB                                 | 746 MB                                 |

PSS per process (repository build, last run): main process 79 MB, core utility process
(`node.mojom.NodeService`) 102 MB, renderer 121 MB, GPU process 68 MB, network service 23 MB, two
zygotes 12 MB each. No plugin host or worker was running at the time of the reading (no viewer
opened, no job).

Compared with the Electron spike (ADR-0006, `spikes/electron/README.md`, same machine): its first
listing (core as a child, folder given in the start URL) had a median of 2082 ms and 383 MB PSS,
its browser variant (Node server plus a fresh Chrome 160) 2962 ms and 518 MB. This measurement
reaches the folder by typing its path into the path bar after the roots list shows (the desktop
app has no start URL), so its first-listing time includes that interaction; the core in a
utility process costs about the same memory as the spike's child process (102 MB against 97 MB).
The app's memory is dominated by Chromium's processes (renderer, GPU, network, zygotes, main:
about 315 of 418 MB); the core is about a quarter, so a comparison with another core runs in
server mode, as decided (decisions-log 2026-12-23).

Not measured: Windows, macOS, Wayland, a real window manager, the Chromium sandbox enabled, warm
starts (an existing data folder), and memory after plugin hosts started.
