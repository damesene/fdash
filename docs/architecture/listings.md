# Listings of folders (ADR-0057)

Part of the [architecture overview](../architecture.md).

The app shows a folder from `GET /fs/list/parts`: the entries come in parts while the core reads them. `GET /fs/list`
answers the same entries as one JSON text, with `filter`, `limit` and `cursor`. It stays for plugin pages, the filter
of a folder that still loads, and small callers.

- **The answer** is JSON lines (`contracts/src/http/listing-parts.ts`): `start` with the folder's path, `part` with the
  columns of up to 4,096 entries (a mount: the page of its provider), then `end` or `error`. What few entries have
  (hidden, link target, number of children, a shown name that differs) names its entry by number. A failure before the
  first part is a normal error body. An answer without a last line was cut off and never counts as the folder.
- **Reading** (`local_vfs/listing.rs`): all names are read and sorted first, then each part is looked up when the
  transport asks for it. Between two parts a listing holds the folder open and the names, but no thread for files
  (`pooled_vfs.rs`), so a slow phone holds nobody up. Dropping the answer stops it. A listing whose next part nobody
  takes for 45 s is closed and fails with `CANCELLED` (`pooled_listing.rs`): Windows renames no folder above an open one. The JSON answer joins the same parts.
  An item that goes away meanwhile is left out.
- **Ports.** `BlockingVfs::open_listing` gives a `ListingReader`, `VfsProvider::list_in_parts` a stream of entries; both
  have defaults that follow the pages of `list`, which mounts use.
- **Numbers of children** share 1.5 s over the whole listing. Counting ends with the part that brings the listing over
  2,000 folders; the parts before keep their numbers.
- **Unchanged.** `end` carries a tag: a digest of the parts, and one of the numbers of children. When a folder has no number
  (the time ran out, it cannot be read, there are too many), only the first counts, or a slow disk would send everything
  at each return. A folder with other items has another time, too; on a file system that does not keep that time (FAT), its number
  may then stay old until the listing changes. With `known=<tag>` the core reads the folder, and answers
  `same` when the tag is still right; else it sends the whole listing. So coming back to the window costs the reading,
  but no transfer, no check and no drawing.
- **Compression** (`fdash-server` `http/gzip.rs`): JSON and JSON lines go out in gzip, level 1, when the client takes it.
  Each part is flushed, so it arrives as soon as before. Whatever announces its length is a file and stays as it is. The
  desktop link is never compressed.
- **The client.** `CoreClient.readListing` checks each line; the desktop app reads it over the `fdash:` scheme.
  `features/panel/listing-queries.ts` joins the rows (`web-core` `partRows`) and shows them when the last part is there, so rows
  never jump; until then the status line counts. The query keeps rows, not DTOs. A row makes its path when asked for it.
