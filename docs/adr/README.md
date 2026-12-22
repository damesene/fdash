# Architecture decision records

One file per decision: `NNNN-kebab-case-title.md`, numbered sequentially, created from
[`template.md`](template.md). Never rewrite an accepted ADR; supersede it with a new one.

Statuses: `Proposed`, `Accepted`, `Superseded by ADR-NNNN`, `Rejected`.

| ADR                                                      | Title                                                                         | Status   |
| -------------------------------------------------------- | ----------------------------------------------------------------------------- | -------- |
| [0001](0001-stack-and-versions.md)                       | Stack and versions                                                            | Accepted |
| [0002](0002-process-per-job.md)                          | Process per job                                                               | Accepted |
| [0003](0003-plugin-execution-contexts.md)                | Plugin execution contexts                                                     | Accepted |
| [0004](0004-vfs-path-model.md)                           | VfsPath model                                                                 | Accepted |
| [0005](0005-single-database-writer.md)                   | Single database writer                                                        | Accepted |
| [0006](0006-future-desktop-shell.md)                     | Future desktop shell (Electron) and deployment-agnostic plugins               | Accepted |
| [0007](0007-job-coordination-in-application.md)          | Job coordination in the application layer                                     | Accepted |
| [0008](0008-contract-driven-http-routes.md)              | Contract-driven HTTP routes without fastify-type-provider-zod                 | Proposed |
| [0009](0009-build-output-with-tsc.md)                    | Compile Node packages with tsc instead of tsup                                | Proposed |
| [0010](0010-plugin-tasks-without-root-access.md)         | Plugin tasks get no roots and read files through the supervisor               | Proposed |
| [0011](0011-plugin-coordination-in-application.md)       | Plugin coordination in the application layer                                  | Proposed |
| [0012](0012-plugin-changes-take-effect-after-restart.md) | Plugin package changes take effect after a controlled restart                 | Accepted |
| [0013](0013-plugin-code-in-a-sandbox-process.md)         | Plugin code in a job runs in a sandbox process                                | Proposed |
| [0014](0014-message-transport-with-binary-streams.md)    | MessageTransport with JSON messages and raw binary streams                    | Accepted |
| [0015](0015-versions-and-event-envelope.md)              | API and build versions, WebSocket envelope with resume                        | Accepted |
| [0016](0016-access-policy.md)                            | AccessPolicy port checked by every use case                                   | Accepted |
| [0017](0017-idempotent-mutations.md)                     | Idempotent mutating requests                                                  | Accepted |
| [0018](0018-versioned-stored-formats.md)                 | Every stored format carries a version and has migrations                      | Accepted |
| [0019](0019-revisions-for-user-data.md)                  | Revisions for user settings and tab sets                                      | Accepted |
| [0020](0020-plugin-sdk-compatibility.md)                 | Plugin SDK compatibility: handshake, capabilities, caller identity, KV scopes | Accepted |
| [0021](0021-rust-core-migration-path.md)                 | A migration path to a Rust core, kept open but not taken                      | Proposed |
| [0023](0023-plugin-runtime-interface-in-wit.md)          | Plugin runtime interface in WIT                                               | Proposed |
| [0024](0024-plugin-tasks-in-a-sandbox-of-the-worker.md)  | Plugin tasks run in a sandbox process of their worker                         | Proposed |
| [0025](0025-when-clauses-and-command-variants.md)        | When clauses and command variants                                             | Proposed |
| [0026](0026-plugin-command-icons.md)                     | Plugin command icons and the plugin badge                                     | Proposed |
| [0027](0027-waiting-plugin-operation-jobs.md)            | Jobs that wait for Start: plugin operations with the target chosen at start   | Accepted |
| [0028](0028-native-title-bar.md)                         | Native title bar: the header as the window's title bar                        | Proposed |
| [0029](0029-upload-jobs.md)                              | An upload is a job                                                            | Proposed |
| [0030](0030-licensing.md)                                | Licensing: AGPL for the application, Apache 2.0 for the plugin SDK, a CLA     | Accepted |
| [0031](0031-features-are-modules.md)                     | Features are modules; the criterion core or feature                           | Accepted |
| [0032](0032-per-user-data-store.md)                      | A generic per-user data store for features                                    | Accepted |
| [0033](0033-folder-download-through-plugin-pack.md)      | Folder and selection download through a plugin's pack operation               | Accepted |
| [0035](0035-plugin-sdk-publishing-and-plugin-builds.md)  | Publishing the plugin SDK, and how plugins are built and packaged             | Proposed |

ADRs required in milestone M0 (brief section 15.5):

- ADR-0001 Stack and versions
- ADR-0002 Process per job
- ADR-0003 Plugin execution contexts
- ADR-0004 VfsPath model
- ADR-0005 Single database writer
- ADR-0006 Future desktop shell (Electron) and deployment-agnostic plugins
