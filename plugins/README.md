# Built-in plugins

Built-in plugins live here, one folder per plugin, and use exactly the same package format and SDK as
external plugins (brief section 8.3). They may import `@fdash/plugin-sdk` only.

| Folder        | What it contributes                                                                          |
| ------------- | -------------------------------------------------------------------------------------------- |
| `archive-zip` | Zip archives opened as folders, unpack, pack and folder downloads (VFS provider, operations) |
| `checksum`    | SHA-256 checksums of the selected files as a report (a command and a task)                   |
| `file-types`  | The default file types and their icons (declarative only, no code)                           |
| `text-viewer` | The text viewer (a page)                                                                     |
