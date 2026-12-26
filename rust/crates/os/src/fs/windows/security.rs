//! Whom a file belongs to and who may open it, on Windows.

use std::io;
use std::os::windows::io::{AsRawHandle as _, BorrowedHandle};
use std::ptr;

use windows_sys::Win32::Foundation::{
    ERROR_INSUFFICIENT_BUFFER, ERROR_INVALID_FUNCTION, ERROR_NOT_SUPPORTED,
};
use windows_sys::Win32::Security::{
    DACL_SECURITY_INFORMATION, GROUP_SECURITY_INFORMATION, GetKernelObjectSecurity,
    OBJECT_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, SE_DACL_AUTO_INHERIT_REQ,
    SE_DACL_AUTO_INHERITED, SE_DACL_PROTECTED, SetKernelObjectSecurity,
};

use super::folder::has_code;
use crate::process::succeeded;

/// A security descriptor in one piece, as the system gives it. In whole `u64`, which its alignment needs.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Descriptor(Vec<u64>);

/// Whether `to` belongs to the user and the group of `from` now.
pub(super) fn take_owner(from: BorrowedHandle<'_>, to: BorrowedHandle<'_>) -> io::Result<bool> {
    let mut is_same = true;
    for part in [OWNER_SECURITY_INFORMATION, GROUP_SECURITY_INFORMATION] {
        let Some(wanted) = Descriptor::of(from, part)? else {
            return Ok(true);
        };
        if Descriptor::of(to, part)?.as_ref() == Some(&wanted) {
            continue;
        }
        // Only some users may give a file away.
        let _ = wanted.set(to, part);
        is_same &= Descriptor::of(to, part)?.as_ref() == Some(&wanted);
    }
    Ok(is_same)
}

/// Whether the access list of `to` is that of `from` now. False when only the folders above would change it in
/// another way later. Access is denied when somebody else could open `to` than `from`.
pub(super) fn take_access_list(
    from: BorrowedHandle<'_>,
    to: BorrowedHandle<'_>,
) -> io::Result<bool> {
    let part = DACL_SECURITY_INFORMATION;
    let Some(wanted) = Descriptor::of(from, part)? else {
        return Ok(true);
    };
    if Descriptor::of(to, part)?.as_ref() == Some(&wanted) {
        return Ok(true);
    }
    let refused = wanted.keeping_inheritance().set(to, part);
    match Descriptor::of(to, part)? {
        Some(now) if now == wanted => Ok(true),
        Some(now) if now.entries().is_some() && now.entries() == wanted.entries() => {
            Ok(now.is_protected() == wanted.is_protected())
        }
        _ => Err(refused
            .err()
            .unwrap_or_else(|| io::ErrorKind::PermissionDenied.into())),
    }
}

impl Descriptor {
    /// None where the filesystem has no such thing (FAT).
    fn of(item: BorrowedHandle<'_>, part: OBJECT_SECURITY_INFORMATION) -> io::Result<Option<Self>> {
        let mut buffer = vec![0_u64; 64];
        loop {
            let size = u32::try_from(size_of_val(buffer.as_slice())).map_err(io::Error::other)?;
            let mut needed = 0;
            // SAFETY: the handle is open; the pointer and the size are those of the buffer.
            let read = succeeded(unsafe {
                GetKernelObjectSecurity(
                    item.as_raw_handle(),
                    part,
                    buffer.as_mut_ptr().cast(),
                    size,
                    &raw mut needed,
                )
            });
            let length = usize::try_from(needed)
                .map_err(io::Error::other)?
                .div_ceil(size_of::<u64>());
            match read {
                Ok(()) => {
                    buffer.truncate(length.max(3));
                    return Ok(Some(Self(buffer)));
                }
                Err(error) if has_code(&error, &[ERROR_INSUFFICIENT_BUFFER]) => {
                    // At least one more, so this ends also when the system says something odd.
                    buffer = vec![0; length.max(buffer.len() + 1)];
                }
                Err(error) if has_code(&error, &[ERROR_NOT_SUPPORTED, ERROR_INVALID_FUNCTION]) => {
                    return Ok(None);
                }
                Err(error) => return Err(error),
            }
        }
    }

    /// The bytes of the access list. None for a file without one, which everybody may open.
    fn entries(&self) -> Option<Vec<u8>> {
        let bytes: Vec<u8> = self.0.iter().flat_map(|word| word.to_ne_bytes()).collect();
        // A descriptor in one piece begins with 20 bytes, of which the last 4 say where the list is.
        let at = bytes.get(16..)?.first_chunk::<4>()?;
        let at = usize::try_from(u32::from_ne_bytes(*at)).ok()?;
        if at == 0 {
            return None;
        }
        let list = bytes.get(at..)?;
        // Its size follows on two bytes.
        let size = u16::from_ne_bytes(*list.get(2..)?.first_chunk::<2>()?);
        Some(list.get(..usize::from(size))?.to_vec())
    }

    fn control(&self) -> u64 {
        self.0.first().map_or(0, |first| first >> 16 & 0xFFFF)
    }

    /// Whether the entries of the folders above stay away.
    fn is_protected(&self) -> bool {
        self.control() & u64::from(SE_DACL_PROTECTED) != 0
    }

    /// The system notes that entries came from the folder only when it is asked to.
    fn keeping_inheritance(&self) -> Self {
        let mut words = self.0.clone();
        if let Some(first) = words.first_mut()
            && self.control() & u64::from(SE_DACL_AUTO_INHERITED) != 0
        {
            // The control bits follow the revision and one more byte.
            *first |= u64::from(SE_DACL_AUTO_INHERIT_REQ) << 16;
        }
        Self(words)
    }

    fn set(&self, item: BorrowedHandle<'_>, part: OBJECT_SECURITY_INFORMATION) -> io::Result<()> {
        let descriptor = ptr::from_ref(self.0.as_slice()).cast_mut().cast();
        // SAFETY: the handle is open; the descriptor came from the system in one piece and is only read.
        succeeded(unsafe { SetKernelObjectSecurity(item.as_raw_handle(), part, descriptor) })
    }
}

#[cfg(test)]
mod tests {
    #![expect(
        clippy::disallowed_methods,
        reason = "a test prepares files and their access lists"
    )]

    use std::fs::{File, OpenOptions};
    use std::os::windows::fs::OpenOptionsExt as _;
    use std::os::windows::io::AsHandle as _;
    use std::path::Path;
    use std::process::Command;

    use windows_sys::Win32::Security::DACL_SECURITY_INFORMATION;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_GENERIC_READ, READ_CONTROL, WRITE_DAC, WRITE_OWNER,
    };

    use super::{Descriptor, take_access_list, take_owner};

    fn icacls(path: &Path, arguments: &[&str]) {
        let changed = Command::new("icacls").arg(path).args(arguments).output();
        assert!(changed.unwrap().status.success(), "{arguments:?}");
    }

    fn opened(path: &Path, more: u32) -> File {
        let access = FILE_GENERIC_READ | READ_CONTROL | more;
        OpenOptions::new().access_mode(access).open(path).unwrap()
    }

    /// `S-1-5-32-546` are the guests, `S-1-5-11` everybody who signed in.
    #[test]
    fn an_access_list_goes_to_the_new_version_whole() {
        let lists: [&[&str]; 4] = [
            &[],
            &["/grant", "*S-1-5-11:(R)"],
            &["/deny", "*S-1-5-32-546:(W)"],
            // The owner alone, so that the user who runs this keeps the access.
            &["/inheritance:r", "/grant", "*S-1-3-4:(F)"],
        ];
        for arguments in lists {
            let folder = tempfile::tempdir().unwrap();
            let (old, new) = (folder.path().join("old"), folder.path().join("new"));
            std::fs::write(&old, "old").unwrap();
            std::fs::write(&new, "new").unwrap();
            if !arguments.is_empty() {
                icacls(&old, arguments);
            }
            // The new file begins with a list of its own that the old one does not have. Its owner may do all,
            // which the folder of the test need not allow.
            icacls(&new, &["/grant", "*S-1-1-0:(R)", "*S-1-3-4:(F)"]);
            let (old, new) = (opened(&old, 0), opened(&new, WRITE_DAC | WRITE_OWNER));
            let list = |file: &File| Descriptor::of(file.as_handle(), DACL_SECURITY_INFORMATION);
            assert_ne!(list(&old).unwrap(), list(&new).unwrap());
            assert!(
                take_access_list(old.as_handle(), new.as_handle()).unwrap(),
                "{arguments:?}"
            );
            assert_eq!(list(&old).unwrap(), list(&new).unwrap());
            assert!(take_owner(old.as_handle(), new.as_handle()).unwrap());
        }
    }
}
