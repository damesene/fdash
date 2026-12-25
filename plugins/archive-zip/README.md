# Zip archives (built-in plugin `archive-zip`)

Opens `.zip` files as read-only folders and packs and unpacks them. It is written in Rust with
`packages/fdash-plugin-sdk`, uses only that SDK and runs in a plugin process like any external plugin (ADR-0042).

## What it does

- **Browse.** Enter on a `.zip` file opens it as a folder (VFS provider `zip`; files without the
  extension but with a zip signature are offered under "Open as"). Archives inside archives open
  the same way. Reading a file decompresses only that entry; a range read skips to the offset.
- **Copy out.** Copy or move a file or folder out of an open archive with F5 or drag and drop.
  It runs as a job; the plugin code runs in a sandbox process of that job.
- **Unpack here** (Alt+F9) and **Unpack to folder** (Alt+Shift+F9): unpacks the selected archives
  into the folder shown, or into a folder named after each archive. Runs as a previewed plan
  (`pluginOperation` `unpack`) with the plan's conflict policy, progress and resume.
- **Pack into zip** (Alt+F5): packs the selected files and folders into `<item>.zip` (one item) or
  `<folder>.zip` in the folder shown (`pluginOperation` `pack`). Not offered inside an archive.

Its commands name the well-known category `archive`: where two or more of them apply, the file menu
and More list them in an "Archive" submenu (owner decision 2026-12-21).

## Format support

- Stored and deflate entries; ZIP64 sizes, offsets and entry counts (read and write).
- Names in UTF-8 (flag or Info-ZIP Unicode path field) or CP437.
- CRC-32 is checked on every full read.
- Encrypted archives (ZipCrypto or AES) and archives with another compression method (bzip2, LZMA, zstd)
  are refused before anything is written; the message names the method. Such an archive still opens as a folder, and
  its other files can be copied out.
- Entries with unsafe names (`..`, absolute paths, NUL, more than 1,000 folders, a part over 4,096 bytes)
  are skipped with a warning.
- An archive of a million files opens. The entries of all open archives share 352 MiB of memory; one that does not fit is
  refused.
- Not supported yet: multi-volume archives, adding to an existing archive, symbolic links
  (skipped with a warning when packing), Unix permissions.

## Code

| Folder or file       | Role                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `plugin/`            | The plugin: provider (`mounts.rs`), operations (`unpack.rs`, `pack.rs`) and commands      |
| `format/`            | Zip reader and writer, a crate without a call to the host                                 |
| `testing/`           | The format as a component of its own, for the tests of both forms only                    |
| `src/`               | The form in TypeScript, kept until both are measured; the modules have the same split     |
| `src/server.test.ts` | The plugin against a fake host, run against both forms: browse, copy out, unpack and pack |

Build: `pnpm --filter @fdash-app/plugin-archive-zip build` (the component `dist/server.wasm`); tests of the Rust form:
`pnpm test:rust-plugins archive-zip` (docs/testing.md "Plugins in Rust").
