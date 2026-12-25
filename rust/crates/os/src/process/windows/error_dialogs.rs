//! Switches off the dialogs that Windows shows for a drive with nothing in it.

use windows_sys::Win32::System::Diagnostics::Debug::{
    GetErrorMode, SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX, SEM_NOOPENFILEERRORBOX,
    SetErrorMode,
};

/// A call to a drive with nothing in it fails, instead of Windows asking the user in a dialog to insert a
/// disk, and a crash shows no dialog either. It holds for this process and those it starts, also for the
/// plugins that run in this executable.
pub fn no_error_dialogs() {
    // SAFETY: both calls only read and write the mode of the process.
    unsafe {
        SetErrorMode(
            GetErrorMode()
                | SEM_FAILCRITICALERRORS
                | SEM_NOGPFAULTERRORBOX
                | SEM_NOOPENFILEERRORBOX,
        )
    };
}
