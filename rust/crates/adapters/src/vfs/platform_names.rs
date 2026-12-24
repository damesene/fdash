//! Counterpart of `packages/adapters-node/src/vfs/platform-names.ts`.

use std::ffi::OsString;

use fdash_domain::{DomainError, DomainErrorCode, EntryName, VfsPath};

/// The names of `path` as the system takes them, or `INVALID_NAME` for one that it cannot store.
pub(super) fn os_names(path: &VfsPath) -> Result<Vec<OsString>, DomainError> {
    let names = path.segments().iter();
    names.map(|name| os_name(name, path)).collect()
}

/// `name` as the system takes it; `path` is for the error.
pub(super) fn os_name(name: &EntryName, path: &VfsPath) -> Result<OsString, DomainError> {
    platform_name(name.as_bytes()).map_err(|problem| {
        DomainError::new(DomainErrorCode::InvalidName, format!("The name {problem}"))
            .with_details([("path", path.to_string().into())])
    })
}

/// Length limits depend on the mounted filesystem (255 bytes on ext4, 255 UTF-16 units on an SMB
/// mount), so they are left to it: a fixed limit would refuse files that exist and are listed (M1-10).
#[cfg(unix)]
fn platform_name(name: &[u8]) -> Result<OsString, String> {
    use std::os::unix::ffi::OsStringExt as _;
    if name.contains(&b'/') {
        return Err("contains '/'".to_owned());
    }
    Ok(OsString::from_vec(name.to_vec()))
}

#[cfg(windows)]
fn platform_name(name: &[u8]) -> Result<OsString, String> {
    windows::windows_name(name).map(OsString::from)
}

/// What Windows stores; its tests run on every system.
#[cfg(any(windows, test))]
mod windows {
    use fdash_domain::is_windows_device_name;

    const WINDOWS_FORBIDDEN: &[u8] = b"<>:\"/\\|?*";
    /// Longest name Windows filesystems store, in UTF-16 code units.
    const MAX_WINDOWS_NAME_UNITS: usize = 255;

    pub(super) fn windows_name(name: &[u8]) -> Result<&str, String> {
        let forbidden = |byte: &&u8| **byte < 0x20 || WINDOWS_FORBIDDEN.contains(byte);
        if let Some(byte) = name.iter().find(forbidden) {
            let character = char::from(*byte);
            return Err(format!(
                "contains '{character}', which Windows does not allow"
            ));
        }
        let Ok(text) = str::from_utf8(name) else {
            return Err("is not valid UTF-8, which Windows cannot store".to_owned());
        };
        if text.encode_utf16().count() > MAX_WINDOWS_NAME_UNITS {
            return Err(format!("longer than {MAX_WINDOWS_NAME_UNITS} characters"));
        }
        if is_windows_device_name(name) {
            return Err("is a reserved name on Windows".to_owned());
        }
        if text.ends_with(['.', ' ']) {
            return Err("ends with a dot or a space, which Windows does not allow".to_owned());
        }
        Ok(text)
    }
}

#[cfg(test)]
mod tests {
    use super::windows::windows_name;

    #[test]
    fn refuses_what_windows_cannot_store() {
        let problem = |name: &[u8]| windows_name(name).err().unwrap_or_default();
        assert!(problem(b"a:b").contains("':'"));
        assert!(problem(b"a\x07").contains("does not allow"));
        assert!(problem(b"a\xff").contains("not valid UTF-8"));
        assert!(problem("é".repeat(256).as_bytes()).contains("longer than 255"));
        assert!(problem(b"nul.txt").contains("reserved"));
        assert!(problem(b"a.").contains("dot or a space"));
        assert!(windows_name("é".repeat(255).as_bytes()).is_ok());
        assert_eq!(windows_name(b"a.b c"), Ok("a.b c"));
    }
}
