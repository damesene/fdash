//! Counterpart of `packages/adapters-node/src/plugins/plugin-package-digest.ts`.

#![expect(
    clippy::disallowed_methods,
    reason = "reads packages on a thread that may block"
)]

use std::path::Path;
use std::{fs, io};

use bytes::Bytes;
use sha2::{Digest as _, Sha256};

/// Files that hold code a plugin process can run: the manifest names them, `dist/` holds them.
const CODE_FILES: [&str; 4] = [".js", ".mjs", ".cjs", ".wasm"];

/// The SHA-256 of a plugin package's code (ADR-0034, codec choice): `manifest.json` and every code file
/// below `dist/`, by relative path in sorted order, each as `<path>\0<length>\0<bytes>`. The core grants
/// a process right such as `--allow-worker` only to a built-in plugin whose digest equals the one
/// taken at startup from the application folder, so another package under the same id, or a changed
/// file, does not get it. It blocks.
pub fn plugin_package_digest(location: &Path) -> io::Result<String> {
    let mut files = vec!["manifest.json".to_owned()];
    code_files(&location.join("dist"), "dist", &mut files);
    files.sort_unstable();
    let mut hash = Sha256::new();
    for file in files {
        let bytes = fs::read(location.join(&file))?;
        hash.update(format!("{file}\0{}\0", bytes.len()));
        hash.update(bytes);
    }
    Ok(format!("{:x}", Bytes::copy_from_slice(&hash.finalize())))
}

/// Adds the code files of a folder; one that cannot be read has none.
fn code_files(folder: &Path, relative: &str, found: &mut Vec<String>) {
    let entries = fs::read_dir(folder).into_iter().flatten().flatten();
    for entry in entries {
        // A name that is not Unicode cannot be one the manifest or the code names.
        let (Ok(name), Ok(kind)) = (entry.file_name().into_string(), entry.file_type()) else {
            continue;
        };
        let relative = format!("{relative}/{name}");
        if kind.is_dir() {
            code_files(&entry.path(), &relative, found);
        } else if kind.is_file() && CODE_FILES.iter().any(|ending| name.ends_with(ending)) {
            found.push(relative);
        }
    }
}
