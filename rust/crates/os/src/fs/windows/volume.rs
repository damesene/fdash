//! No counterpart: the drives of the machine.

use std::ffi::OsStr;
use std::io;
use std::os::windows::ffi::OsStrExt as _;
use std::path::Path;
use std::ptr;

use windows_sys::Win32::Foundation::{
    ERROR_INVALID_DRIVE, ERROR_NO_MEDIA_IN_DRIVE, ERROR_NOT_READY, ERROR_PATH_NOT_FOUND, MAX_PATH,
};
use windows_sys::Win32::Storage::FileSystem::{GetLogicalDrives, GetVolumeInformationW};
use windows_sys::Win32::System::SystemServices::{
    FILE_READ_ONLY_VOLUME, FILE_SUPPORTS_REPARSE_POINTS,
};

use super::Root;
use crate::process::succeeded;

/// The file system on a drive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Volume {
    /// The number of the disk, as [`Root::device`] tells it.
    pub device: Option<u64>,
    /// The name its owner gave it.
    pub name: Option<String>,
    pub writable: bool,
    /// Whether it can hold symbolic links.
    pub stores_links: bool,
}

/// The letters that name a drive now, `A` first. Asks no drive, so it answers at once.
pub fn drive_letters() -> Vec<char> {
    // SAFETY: the call takes nothing.
    let drives = unsafe { GetLogicalDrives() };
    let letters = ('A'..='Z').enumerate();
    letters
        .filter(|(place, _)| drives >> place & 1 == 1)
        .map(|(_, letter)| letter)
        .collect()
}

/// Asks the drive at `root` (`C:\`); none when nothing is in it or it is gone. A network drive may take
/// very long to answer. Windows shows a dialog for an empty drive unless
/// [`no_error_dialogs`](crate::process::no_error_dialogs) was called.
pub fn volume_at(root: &Path) -> io::Result<Option<Volume>> {
    let path: Vec<u16> = OsStr::encode_wide(root.as_os_str()).chain([0]).collect();
    let mut name = [0_u16; MAX_PATH as usize + 1];
    let mut flags = 0;
    // SAFETY: the path ends with 0; the pointers are to values that live until the call returns, the
    // length is that of the name; what is not wanted may be null.
    let asked = succeeded(unsafe {
        GetVolumeInformationW(
            path.as_ptr(),
            name.as_mut_ptr(),
            MAX_PATH + 1,
            ptr::null_mut(),
            ptr::null_mut(),
            &raw mut flags,
            ptr::null_mut(),
            0,
        )
    });
    if let Err(error) = asked {
        let code = error.raw_os_error().map(i32::cast_unsigned);
        let is_empty = matches!(
            code,
            Some(
                ERROR_NOT_READY
                    | ERROR_NO_MEDIA_IN_DRIVE
                    | ERROR_INVALID_DRIVE
                    | ERROR_PATH_NOT_FOUND
            )
        );
        return if is_empty { Ok(None) } else { Err(error) };
    }
    let device = Root::open(root).and_then(|root| root.device()).ok();
    let device = device.filter(|device| *device != 0);
    let name = name.split(|unit| *unit == 0).next().unwrap_or_default();
    let name = String::from_utf16_lossy(name).trim().to_owned();
    Ok(Some(Volume {
        device,
        name: Some(name).filter(|name| !name.is_empty()),
        writable: flags & FILE_READ_ONLY_VOLUME == 0,
        stores_links: flags & FILE_SUPPORTS_REPARSE_POINTS != 0,
    }))
}
