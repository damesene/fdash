# Architecture decision records

One file per decision: `NNNN-kebab-case-title.md`, numbered sequentially, created from
[`template.md`](template.md). Numbers 0022 and 0036 were never used;
they are skipped, not missing. Never rewrite an accepted ADR; supersede it with a new one.

ADRs from before [ADR-0043](0043-the-core-is-written-in-rust.md) name packages, files and tests of the Node core; `domain`,
`application`, `core-api`, `adapters-node` and `job-runtime` are today the crates `fdash-domain`, `fdash-application`,
`fdash-core-api`, `fdash-adapters` and `fdash-job-runtime`.

Statuses: `Proposed`, `Accepted`, `Superseded by ADR-NNNN`, `Rejected`.

| ADR                                                              | Title                                                                         | Status                                                                      |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [0001](0001-stack-and-versions.md)                               | Stack and versions                                                            | Accepted                                                                    |
| [0002](0002-process-per-job.md)                                  | Process per job                                                               | Accepted                                                                    |
| [0003](0003-plugin-execution-contexts.md)                        | Plugin execution contexts                                                     | Accepted                                                                    |
| [0004](0004-vfs-path-model.md)                                   | VfsPath model                                                                 | Accepted (owner 2026-12-19)                                                 |
| [0005](0005-single-database-writer.md)                           | Single database writer                                                        | Accepted                                                                    |
| [0006](0006-future-desktop-shell.md)                             | Future desktop shell (Electron) and deployment-agnostic plugins               | Accepted                                                                    |
| [0007](0007-job-coordination-in-application.md)                  | Job coordination in the application layer                                     | Accepted                                                                    |
| [0008](0008-contract-driven-http-routes.md)                      | Contract-driven HTTP routes without fastify-type-provider-zod                 | Accepted (owner delegation 2026-12-20)                                      |
| [0009](0009-build-output-with-tsc.md)                            | Compile Node packages with tsc instead of tsup                                | Accepted (owner delegation 2026-12-20)                                      |
| [0010](0010-plugin-tasks-without-root-access.md)                 | Plugin tasks get no roots and read files through the supervisor               | Superseded by ADR-0024                                                      |
| [0011](0011-plugin-coordination-in-application.md)               | Plugin coordination in the application layer                                  | Accepted (owner delegation 2026-12-20)                                      |
| [0012](0012-plugin-changes-take-effect-after-restart.md)         | Plugin package changes take effect after a controlled restart                 | Accepted (owner)                                                            |
| [0013](0013-plugin-code-in-a-sandbox-process.md)                 | Plugin code in a job runs in a sandbox process                                | Accepted (owner delegation 2026-12-20)                                      |
| [0014](0014-message-transport-with-binary-streams.md)            | MessageTransport with JSON messages and raw binary streams                    | Accepted (owner 2026-12-19)                                                 |
| [0015](0015-versions-and-event-envelope.md)                      | API and build versions, WebSocket envelope with resume                        | Accepted (owner 2026-12-19)                                                 |
| [0016](0016-access-policy.md)                                    | AccessPolicy port checked by every use case                                   | Accepted (owner 2026-12-19)                                                 |
| [0017](0017-idempotent-mutations.md)                             | Idempotent mutating requests                                                  | Accepted (owner 2026-12-19)                                                 |
| [0018](0018-versioned-stored-formats.md)                         | Every stored format carries a version and has migrations                      | Accepted (owner 2026-12-19)                                                 |
| [0019](0019-revisions-for-user-data.md)                          | Revisions for user settings and tab sets                                      | Accepted (owner 2026-12-19)                                                 |
| [0020](0020-plugin-sdk-compatibility.md)                         | Plugin SDK compatibility: handshake, capabilities, caller identity, KV scopes | Accepted (owner 2026-12-19)                                                 |
| [0021](0021-rust-core-migration-path.md)                         | A migration path to a Rust core; it replaces the Node core                    | Accepted (owner delegation 2026-12-22, amended by the owner 2026-12-24)     |
| [0023](0023-plugin-runtime-interface-in-wit.md)                  | Plugin runtime interface in WIT                                               | Accepted (owner delegation 2026-12-22)                                      |
| [0024](0024-plugin-tasks-in-a-sandbox-of-the-worker.md)          | Plugin tasks run in a sandbox process of their worker                         | Accepted (owner delegation 2026-12-22)                                      |
| [0025](0025-when-clauses-and-command-variants.md)                | When clauses and command variants                                             | Accepted (owner 2026-12-21, as built: delegation)                           |
| [0026](0026-plugin-command-icons.md)                             | Plugin command icons and the plugin badge                                     | Accepted (owner 2026-12-21, as built: delegation)                           |
| [0027](0027-waiting-plugin-operation-jobs.md)                    | Jobs that wait for Start: plugin operations with the target chosen at start   | Accepted (owner 2026-12-21)                                                 |
| [0028](0028-native-title-bar.md)                                 | Native title bar: the header as the window's title bar                        | Accepted (owner 2026-12-21)                                                 |
| [0029](0029-upload-jobs.md)                                      | An upload is a job                                                            | Accepted (owner 2026-12-21)                                                 |
| [0030](0030-licensing.md)                                        | Licensing: AGPL for the application, Apache 2.0 for the plugin SDK, a CLA     | Accepted (owner 2026-12-21)                                                 |
| [0031](0031-features-are-modules.md)                             | Features are modules                                                          | Accepted (owner 2026-12-21)                                                 |
| [0032](0032-per-user-data-store.md)                              | A generic per-user data store for features                                    | Accepted (owner 2026-12-21)                                                 |
| [0033](0033-folder-download-through-plugin-pack.md)              | Folder and selection download through a plugin's pack operation               | Accepted (owner 2026-12-21)                                                 |
| [0034](0034-file-renditions-and-placeholders.md)                 | File renditions (thumbnails) and ThumbHash placeholders from plugins          | Accepted (owner 2026-12-22, amended: content probe, comparison refinements) |
| [0035](0035-plugin-sdk-publishing-and-plugin-builds.md)          | Publishing the plugin SDK, and how plugins are built and packaged             | Accepted (decided under owner delegation, 2026-12-22)                       |
| [0037](0037-wasm-component-loader.md)                            | The WebAssembly component loader in the plugin process                        | Accepted (decided under owner delegation, 2026-12-22)                       |
| [0038](0038-tab-kinds-frame-layer-and-windows.md)                | Tab kinds, a frame layer and detachable windows                               | Accepted (owner 2026-12-24)                                                 |
| [0039](0039-synchronous-file-calls-in-the-worker.md)             | The job worker calls local filesystems synchronously                          | Accepted (owner 2026-12-23)                                                 |
| [0040](0040-differences-of-the-rust-core.md)                     | Where the Rust core differs from the Node core                                | Proposed (2026-12-24)                                                       |
| [0041](0041-desktop-app-with-a-native-core.md)                   | The desktop app reaches a native core through its main process                | Accepted (owner 2026-12-24)                                                 |
| [0042](0042-wasm-plugins-in-wasmtime.md)                         | WebAssembly plugins run in wasmtime inside the Rust executable                | Accepted (owner 2026-12-24)                                                 |
| [0043](0043-the-core-is-written-in-rust.md)                      | The core is written in Rust; the Node core leaves the repository              | Accepted (owner 2026-12-24)                                                 |
| [0044](0044-drives-as-roots-of-the-desktop-app.md)               | The desktop app shows the drives of the machine as roots                      | Proposed (2026-12-24)                                                       |
| [0045](0045-a-plugins-page-starts-its-tasks.md)                  | A plugin's page starts its tasks, as quiet jobs                               | Accepted (2026-12-25)                                                       |
| [0046](0046-a-plugins-page-uses-its-store.md)                    | A plugin's page uses the store of its plugin                                  | Accepted (2026-12-25)                                                       |
| [0047](0047-plugin-repositories.md)                              | Plugin repositories, an index file at any address                             | Accepted (2026-12-25) for its first version                                 |
| [0048](0048-the-apis-are-guarded-by-fingerprints-and-cases.md)   | The APIs are guarded by fingerprints and by a case for every part             | Proposed (2026-12-25)                                                       |
| [0049](0049-editing-files-in-place.md)                           | Editing files in place                                                        | Accepted (owner 2026-12-26), step 1                                         |
| [0050](0050-described-screens-for-plugins.md)                    | Described screens for plugins, beside web pages                               | Proposed (2026-12-25)                                                       |
| [0051](0051-the-core-searches-and-counts-lines-of-text-files.md) | The core searches and counts lines of text files for a viewer                 | Accepted (2026-12-25)                                                       |
| [0052](0052-a-plugins-page-changes-its-settings.md)              | A plugin's page changes the settings of its plugin                            | Accepted (2026-12-25)                                                       |
| [0053](0053-settings-for-every-device-and-for-the-phone.md)      | Settings have one value for every device and may have another for the phone   | Proposed (2026-12-26)                                                       |
| [0055](0055-undo-of-finished-jobs.md)                            | Undo of a finished job is a guarded plan built from its recorded steps        | Accepted (owner, 2026-12-26); its records are built                         |
| [0056](0056-the-core-is-divided-by-domain.md)                    | The core is divided by domain, with the layers inside                         | Accepted for steps 0 to 2 and the size rule (2026-12-26)                    |

ADRs required in milestone M0 (brief section 15.5):

- ADR-0001 Stack and versions
- ADR-0002 Process per job
- ADR-0003 Plugin execution contexts
- ADR-0004 VfsPath model
- ADR-0005 Single database writer
- ADR-0006 Future desktop shell (Electron) and deployment-agnostic plugins
