# Changelog of fdash

What changes for people who run and use fdash: the server with its web app, released as a Docker image. The desktop
app has [its own changelog](https://github.com/fdash-app/fdash/blob/main/apps/desktop/CHANGELOG.md). The style is that of
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Until 1.0, a new minor version (0.10.0) has new features and may
break things, which "Breaking changes" then names first; a new patch version (0.9.1) only fixes.

## Unreleased

### Breaking changes

- The configuration file is `fdash.toml` now. `fdash.yaml` is not read any more and nothing converts it: before you update, write its values into `/config/fdash.toml` by hand; the keys are the same. If you mount the file itself or set `FDASH_CONFIG`, change the name there too. fdash never touches the old file; as long as `fdash.toml` is missing, the log warns about it. Without roots fdash does not start, as before; `FDASH_ROOTS` and the other variables work as they did. Roots before:

  ```yaml
  roots:
    - id: media
      path: /data/media
      writable: false
  ```

  and now, with one `[[roots]]` for each:

  ```toml
  [[roots]]
  id = "media"
  path = "/data/media"
  writable = false
  ```

  Settings such as `jobs:` become a section `[jobs]` with `maxConcurrent = 4`, and a value `null` is left out. Write Windows paths in single quotes: `'D:\Media'`.

### Added

- A plugin's tab can move to a window of its own and back, as a viewer can: "Move to a new window" in its header or in the menu of its tab. What you were doing goes along, and previews of plans, questions and the progress of its jobs show in that window. Closing the window closes the plugin; "Attach back" returns it to its panel.
- For plugin authors: in a window of its own `invokeCommand`, `startTask` and `cancelTask` now work, for viewers too. `openPath` and commands that open a page are still refused.

### Changed

- A plugin's plan that is open for review in two windows is decided once: the other preview closes with a message, and fdash refuses to start the plan again with other choices.
- Scrolling fast through a large folder is smoother: far fewer frames are late, on the desktop and on a phone.

### Fixed

- Large folders open faster and take less memory, in the browser and on the server: the list comes in parts, and the status line counts what has arrived. Over the network it is compressed, and a folder in which nothing changed is not sent again. The scrollbar reaches the last file also in folders of several hundred thousand files, and other touch sizes keep your place in the list.
- Home, End and the other cursor keys show the cursor again when you scrolled away from it, also when it is on the first or last row already and stays there.
- A list no longer jumps back to the cursor when only its height changes: another window size, a turned phone, a bar that appears under it.
- On Windows no process of fdash stays behind when fdash ends just as it starts a plugin or a job. Such a process did nothing, but it kept the program's file in use until you ended it or restarted the computer.

## 0.11.0 - 2026-12-26

### Added

- For plugin authors: a plugin can describe a screen as data instead of shipping a web page, and fdash draws it: tables with editable cells, forms, cards, details beside a list, dialogs. It follows the theme and works on a phone. A preview (`pnpm preview:screens`) and test support come with the SDK. The API is new and may still change.
- Plugins can propose changes inside existing files, such as the tags of songs. The preview tells of each file what the plugin says it changes (before and after), its old and new size, how much is written and which other files bytes come from, and nothing happens until you confirm. fdash writes the new file beside the old one, checks it and only then replaces the old one. A file that changed meanwhile or that another program uses stays as it is, with a warning.
- The preview of a plugin's plan is made for hundreds of files: one line for each changed file, what a folder's files have in common said once, and the details behind an arrow. Counts at the top lead to hard links, files unlike the others and changes that the plugin does not explain; in long plans also to each kind of operation. The up and down arrow keys walk through the list.
- A file with several names (hard links), such as a seeded download, is not ticked in that preview, because the change would separate the names. Tick it to change it anyway.
- The server starts its output with the name fdash in large letters and its version. It goes to the standard error; the log on the standard output stays JSON, one object per line.
- For plugin authors: a viewer can ask fdash for a line of a text file of any size, by its number or by a place in it, and for the places or the number of matches of a text (`page.text(path)`, plugin API 0.6.1).
- The text viewer shows files of any size. It opens a log of several hundred MB at once, at any place, and keeps only the text around that place in memory. The scrollbar stands for the whole file, and Home and End go to its ends.
- The text viewer reads UTF-16 files that start with a byte order mark.
- The text viewer has word wrap, which its button "Wrap" (Alt+Z) switches off and on. It is a setting of the plugin as well, and a phone can have its own.
- The text viewer shows line numbers when you switch them on ("Numbers", Alt+N) and goes to a line ("Line…", Ctrl+G), also in files of several hundred MB.
- The text viewer searches the whole file, whatever its size ("Find", Ctrl+F): next, previous, "3 of 120", match case, and Stop for a search that takes long. The server searches; a search is not in the list of jobs.
- "Follow" (Alt+O) in the text viewer keeps the end of a growing file in view, such as a log. It pauses while you scroll up, and notices when a new file takes the place of the old one.
- "Select all" in a large text file says that it selected only the loaded part, and how much that is.

### Changed

- When a plugin's plan writes over an existing file, the file keeps its permissions, owner and other attributes.
- Settings are one window with categories and a search over everything, keyboard shortcuts and plugins included. The window keeps its size, and on a phone it fills the screen.
- Every change in the settings is saved at once; there is no Save button any more. A change that could not be saved is marked at its category until you try it again or change it.
- The plugins page shows one short row for each plugin, with a switch and the label "Built in" where it applies. Version, source, permissions, settings and "Remove…" are on the plugin's own page.
- Panels, controls, touch sizes, mouse, right button, new tabs by swiping, drop on touch and thumbnails are now settings of yours on the server, no longer of one browser. fdash takes over what you chose in a browser the first time you open it there; where two browsers differ, the first one wins.
- A phone can have values of its own, for every setting, the settings of plugins, shortcuts and the action bar too. The switch "Everywhere | Phone" says which values you see; it starts with Phone on a phone. A changed value is marked, says what the other one is, and one press puts it back.
- Every setting that differs from its default has a button that puts it back.
- The page "File types" lists the viewers you chose with "Always use", so you can choose another one or none.
- The image viewer has one setting "Image size" instead of one for small and one for large screens. If you changed either of them, choose the size again; the old values are not taken over. "Auto" limits the size on a phone only, no longer in a small panel on a computer.
- A plugin's settings changed in one window or on one device now reach its open pages everywhere at once.
- **Going back to fdash 0.10 needs a step by hand:** fdash 0.10 does not start any more once this version has run, because this version upgrades the job database (`fdash.db`) at its first start and, when you change a setting, the settings (`users/<user>/settings.json`). Back up `/config` before you update; to go back, stop fdash and restore that backup.

### Fixed

- On a touch screen, "More actions" opens again when the bar has room for all of fdash's own actions and only actions of plugins are left for the menu.
- Scrolling a folder with tens of thousands of pictures stays smooth while their thumbnails arrive.

## 0.10.0 - 2026-12-25

### Added

- Install plugins inside fdash: "Available" on the plugins page lists the plugins of the fdash plugin repository. Search it, install a plugin or choose another version. Pre-releases show on demand, and a version that does not fit says why.
- "Check for updates" on the plugins page finds newer versions of plugins that came from the repository. fdash asks the repository only when you open "Available" or check for updates, and nothing updates by itself.
- Before an update, fdash marks the permissions that the new version asks for in addition.

### Changed

- "Install plugin…" on the plugins page is now called "Install from file…".
- On the plugins page, plugins with an update come first, then the ones you installed, then the built-in ones.
- Installing a plugin over one of the same id from another source (your own package, or a repository) deletes its settings and stored data, unless you choose to keep them.
- **Going back to fdash 0.9 needs a step by hand:** fdash 0.9 does not start with the list of plugin states (`plugins/state.json`) that this version writes, from the first plugin you install, remove or switch on or off. Stop fdash and restore your backup of `/config`. Without a backup, move that one file away: your plugins and their data stay, and every plugin is switched on again.

### Fixed

- The page of a plugin no longer has a second X in its header. Close the page with the X of its tab or with Alt+W.
- In the dark theme the panel no longer flashes in a lighter grey while a viewer or a plugin's page opens.
- With the theme set to dark on a light system, or the other way round, fdash and a viewer's own window start in the chosen theme and no longer flash in the other one.

## 0.9.0 - 2026-12-25

The first release of fdash, a file manager for your own server that you use from a browser on a computer or a phone.

**No login of its own:** whoever reaches fdash can read, change and delete every file in the folders you give it. Run it
only behind a reverse proxy that asks for a login. The
[README](https://github.com/fdash-app/fdash#security-model-read-this-first) explains it and has a complete example.

**Until 1.0, an update may set stored settings, tabs and jobs aside and start with defaults.** Your own files are not
touched by that. Back up `/config` before you update.

### Added

- Two panels with tabs on a wide screen, worked by keyboard or mouse; one panel at a time on a phone, where you swipe between tabs.
- Copy, move, rename and delete files and folders, create folders, upload from your computer and download files, or whole folders as a ZIP archive.
- Deleted files are gone at once: there is no trash.
- Copies, moves, renames, deletes, uploads and downloads of whole folders run as jobs in the background, each in a process of its own. You can cancel a job, try a failed one again, and resume one after a restart of the server.
- fdash looks for conflicts before a copy or a move starts and asks you what to do with files that already exist.
- Type in a list to filter it by name.
- Viewers for images, text and PDF files, and thumbnails for JPEG, PNG and WebP. On a computer a viewer can move to a window of its own.
- ZIP archives open like folders; pack files into a new archive or unpack one.
- SHA-256 checksums of the selected files.
- Bookmarks, saved sets of tabs, a light and a dark theme, and keyboard shortcuts that you can change.
- The web app can be installed on a computer or a phone, over HTTPS.
- Plugins that you install, update and remove in the app. fdash restarts for that; switching a plugin on or off needs no restart.
- Folders can be offered for reading only.
- Docker images for amd64 and arm64. fdash runs as the user and group you choose, not as root.
