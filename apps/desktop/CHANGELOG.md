# Changelog of the fdash desktop app

What changes for people who use the desktop app. It has fdash itself inside, whose changes are in
[the changelog of fdash](https://github.com/fdash-app/fdash/blob/main/CHANGELOG.md); the release notes name the version. The
style is that of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Until 1.0, a new minor version (0.2.0) has new
features and may break things, which "Breaking changes" then names first; a new patch version (0.1.1) only fixes.

## Unreleased

### Breaking changes

- The file with your folders is `core/fdash.toml` in the app's data folder now (on Windows `%APPDATA%\fdash\core`). The app writes a new one with your home folder at its next start and does not read the old `fdash.yaml` any more, but leaves it there: if you added folders, made one read-only or switched the drives off, write that into the new file and start the app again. Until then the app shows your home folder and all drives, and all of them can be changed. A folder looked like `- id: media` with `path: 'D:\Media'` below; now it is

  ```toml
  [[roots]]
  id = "media"
  path = 'D:\Media'
  ```

## 0.3.0 - 2026-12-26

### Added

- The app has fdash 0.11.0 inside. What is new in it is in [the changelog of fdash](https://github.com/fdash-app/fdash/blob/main/CHANGELOG.md).

### Changed

- **Going back to 0.2 needs a step by hand:** 0.2 does not start any more once this version has run, because this version upgrades the job database (`fdash.db`) at its first start and, when you change a setting, the settings (`users/<user>/settings.json`). Back up the folder `core` in the app's data folder before you update; to go back, stop fdash and restore that backup.

## 0.2.0 - 2026-12-25

### Added

- Install and update plugins from the fdash plugin repository inside the app: "Available" and "Check for updates" on the plugins page. The app asks the repository only then.

### Changed

- **Going back to 0.1 needs a step by hand:** 0.1 does not start with the list of plugin states (`plugins/state.json`) that this version writes, from the first plugin you install, remove or switch on or off. Stop fdash and restore your backup of the folder `core` in the app's data folder. Without a backup, move that one file away: your plugins and their data stay, and every plugin is switched on again.

### Fixed

- The page of a plugin no longer has a second X in its header. Close the page with the X of its tab or with Alt+W.
- In the dark theme the panel no longer flashes in a lighter grey while a viewer or a plugin's page opens.
- With the theme set to dark on a light system, or the other way round, fdash and a viewer's own window start in the chosen theme and no longer flash in the other one.

## 0.1.0 - 2026-12-25

The first release of the desktop app, a preview: fdash on your own computer, without Docker, a server or a login.

**Until 1.0, an update may set stored settings, tabs and jobs aside and start with defaults.** Your own files are not
touched by that.

**Known limits:** the app is built on a beta version of Electron. The files are not signed, so Windows warns about an
unknown publisher (choose "More info", then "Run anyway"). The app does not update itself, and there is none for macOS.

### Added

- The panels, jobs, viewers, archives and plugins of fdash 0.9.0 for the files on your computer.
- Your home folder and all drives are there from the start; on Linux the whole file system is one entry. More folders, folders for reading only and the switch that hides the drives are in the file `core/fdash.yaml` in the app's data folder.
- For Linux (x64) an AppImage and a deb package (glibc 2.34 or newer, such as Ubuntu 22.04 or Debian 12).
- For Windows (x64) an installer, which is experimental.
