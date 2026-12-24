//! No counterpart: starting a child with `posix_spawn`, and socket pairs as its pipes (as libuv makes them).

use std::ffi::{CString, OsStr, OsString};
use std::io;
use std::mem::MaybeUninit;
use std::net::Shutdown;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::net::UnixStream;
use std::sync::{Mutex, PoisonError};

use rustix::io::{Errno, fcntl_dupfd_cloexec, fcntl_setfd, retry_on_intr};
use rustix::process::{
    Pid, Signal as SystemSignal, WaitId, WaitIdOptions, kill_process, kill_process_group, waitid,
};

use super::{CHANNEL_VARIABLES, Channel, ChildSpec, ExitStatus, LinkEnds, Signal};

/// The child's descriptors: the channel, bytes in, bytes out.
const CHILD_FDS: [RawFd; 3] = [3, 4, 5];
/// The first descriptor that is neither a standard stream nor part of the link.
pub(super) const FIRST_FD_AFTER_LINK: libc::c_uint = 6;
/// Above every descriptor the child is given, so that none is overwritten while they are put in place.
const FIRST_FREE_FD: RawFd = 10;

/// One end of a link's pipe. Reading and writing may happen at the same time.
#[derive(Debug)]
pub struct PipeEnd {
    socket: UnixStream,
}

impl PipeEnd {
    fn new(fd: OwnedFd) -> io::Result<Self> {
        let socket = UnixStream::from(fd);
        socket.set_nonblocking(false)?;
        Ok(Self { socket })
    }

    /// Waits for bytes; 0 when the peer or [`PipeEnd::close`] ended the pipe.
    pub fn read(&self, buffer: &mut [u8]) -> io::Result<usize> {
        match retry_on_intr(|| rustix::io::read(&self.socket, &mut *buffer)) {
            // The peer ended with bytes of ours unread.
            Err(Errno::CONNRESET) => Ok(0),
            result => Ok(result?),
        }
    }

    pub fn write_all(&self, mut bytes: &[u8]) -> io::Result<()> {
        let flags = rustix::net::SendFlags::NOSIGNAL;
        while !bytes.is_empty() {
            let written = retry_on_intr(|| rustix::net::send(&self.socket, bytes, flags))?;
            bytes = bytes.get(written..).unwrap_or_default();
        }
        Ok(())
    }

    /// Ends the pipe: the peer still reads what was written, a waiting read or write returns.
    pub fn close(&self) {
        // It fails only when the peer is gone already.
        let _gone = self.socket.shutdown(Shutdown::Both);
    }
}

/// A started process.
#[derive(Debug)]
pub struct Child {
    pid: Pid,
    own_group: bool,
    /// Whether the process was collected. Its number may belong to another one from then on.
    collected: Mutex<bool>,
}

impl Child {
    pub fn pid(&self) -> u32 {
        self.pid.as_raw_nonzero().get().unsigned_abs()
    }

    /// Waits until the process ends, and then ends what is left of its group. Call it once, from one thread.
    pub fn wait(&self) -> io::Result<ExitStatus> {
        let ended = WaitIdOptions::EXITED;
        // Seen first and collected under the lock, so that no signal goes to another process.
        retry_on_intr(|| waitid(WaitId::Pid(self.pid), ended | WaitIdOptions::NOWAIT))?;
        let mut collected = self
            .collected
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if self.own_group {
            // Nobody else hears that the process has gone, for example a plugin in an endless loop. Until the
            // process is collected, its number and so its group's cannot be another one's.
            let _nobody_left = kill_process_group(self.pid, SystemSignal::KILL);
        }
        let status = retry_on_intr(|| waitid(WaitId::Pid(self.pid), ended))?;
        *collected = true;
        status
            .and_then(|status| {
                let code = status
                    .exit_status()
                    .map(|code| ExitStatus::Code(code.into()));
                code.or_else(|| status.terminating_signal().map(ExitStatus::Signal))
            })
            .ok_or_else(|| io::Error::other("the process has no exit status"))
    }

    /// Signals the process and, unless it shares the caller's group, everything in its group.
    pub fn kill(&self, signal: Signal) -> io::Result<()> {
        let signal = match signal {
            Signal::Term => SystemSignal::TERM,
            Signal::Kill => SystemSignal::KILL,
        };
        let collected = self
            .collected
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if *collected {
            return Ok(());
        }
        let sent = if self.own_group {
            kill_process_group(self.pid, signal)
        } else {
            kill_process(self.pid, signal)
        };
        match sent {
            // Gone already, which is what was asked for.
            Ok(()) | Err(Errno::SRCH) => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
}

pub(super) fn spawn(spec: &ChildSpec) -> io::Result<(Child, LinkEnds)> {
    let (messages, child_messages) = pair()?;
    let (bytes_out, child_in) = pair()?;
    let (bytes_in, child_out) = pair()?;
    let ends = LinkEnds {
        messages: Channel::new(messages),
        bytes_out,
        bytes_in,
    };
    let child = start(spec, &[child_messages, child_in, child_out])?;
    Ok((child, ends))
}

/// Our end and the child's.
fn pair() -> io::Result<(PipeEnd, OwnedFd)> {
    let (ours, theirs) = UnixStream::pair()?;
    let theirs = fcntl_dupfd_cloexec(&theirs, FIRST_FREE_FD)?;
    Ok((PipeEnd::new(ours.into())?, theirs))
}

fn start(spec: &ChildSpec, pipes: &[OwnedFd; 3]) -> io::Result<Child> {
    let program = c_string(&spec.program)?;
    let args = spec.args.iter().map(|arg| c_string(arg));
    let args = std::iter::once(Ok(program.clone()))
        .chain(args)
        .collect::<io::Result<Vec<_>>>()?;
    let ours =
        CHANNEL_VARIABLES.map(|(name, value)| c_string(OsStr::new(&format!("{name}={value}"))));
    let env = spec.env.iter().map(|(name, value)| {
        let mut entry = OsString::from(name);
        entry.push("=");
        entry.push(value);
        c_string(&entry)
    });
    let env = env.chain(ours).collect::<io::Result<Vec<_>>>()?;
    let actions = FileActions::new(pipes)?;
    let attributes = Attributes::new(!spec.same_group)?;
    let mut pid: libc::pid_t = 0;
    let args = pointers(&args);
    let env = pointers(&env);
    // SAFETY: the program, the arguments and the environment are C strings that live until the end of
    // this function, both lists end with a null pointer, and the actions and attributes are initialised.
    check(unsafe {
        libc::posix_spawnp(
            &raw mut pid,
            program.as_ptr(),
            &raw const actions.0,
            &raw const attributes.0,
            args.as_ptr().cast(),
            env.as_ptr().cast(),
        )
    })?;
    let pid = Pid::from_raw(pid).ok_or_else(|| io::Error::other("no process was started"))?;
    Ok(Child {
        pid,
        own_group: !spec.same_group,
        collected: Mutex::new(false),
    })
}

fn c_string(text: &OsStr) -> io::Result<CString> {
    CString::new(text.as_bytes()).map_err(io::Error::from)
}

fn pointers(texts: &[CString]) -> Vec<*const libc::c_char> {
    let texts = texts.iter().map(|text| text.as_ptr());
    texts.chain([std::ptr::null()]).collect()
}

/// The functions of `posix_spawn` return the error.
fn check(code: libc::c_int) -> io::Result<()> {
    match code {
        0 => Ok(()),
        code => Err(io::Error::from_raw_os_error(code)),
    }
}

/// What the child does with its descriptors before the program starts. Everything of ours is opened
/// with `CLOEXEC`; `closefrom` also closes what another program left open in this process.
struct FileActions(libc::posix_spawn_file_actions_t);

impl FileActions {
    fn new(pipes: &[OwnedFd; 3]) -> io::Result<Self> {
        let mut actions = MaybeUninit::uninit();
        // SAFETY: the call initialises the value it is given.
        check(unsafe { libc::posix_spawn_file_actions_init(actions.as_mut_ptr()) })?;
        // SAFETY: the call above succeeded.
        let mut actions = Self(unsafe { actions.assume_init() });
        let all = &raw mut actions.0;
        // SAFETY: the actions are initialised and the path is a C string.
        check(unsafe {
            libc::posix_spawn_file_actions_addopen(all, 0, c"/dev/null".as_ptr(), libc::O_RDONLY, 0)
        })?;
        for (pipe, fd) in pipes.iter().zip(CHILD_FDS) {
            // SAFETY: the actions are initialised; the descriptor is open until the child has started.
            check(unsafe { libc::posix_spawn_file_actions_adddup2(all, pipe.as_raw_fd(), fd) })?;
        }
        let first = libc::c_int::try_from(FIRST_FD_AFTER_LINK).map_err(io::Error::other)?;
        // SAFETY: the actions are initialised.
        check(unsafe { libc::posix_spawn_file_actions_addclosefrom_np(all, first) })?;
        Ok(actions)
    }
}

impl Drop for FileActions {
    fn drop(&mut self) {
        // SAFETY: the value was initialised and is not used after this.
        unsafe { libc::posix_spawn_file_actions_destroy(&raw mut self.0) };
    }
}

/// The child's process group, and signals as a program expects them: this process ignores `SIGPIPE`
/// (Rust's start does that) and may block others, and a child would inherit both.
struct Attributes(libc::posix_spawnattr_t);

impl Attributes {
    fn new(own_group: bool) -> io::Result<Self> {
        let mut attributes = MaybeUninit::uninit();
        // SAFETY: the call initialises the value it is given.
        check(unsafe { libc::posix_spawnattr_init(attributes.as_mut_ptr()) })?;
        // SAFETY: the call above succeeded.
        let mut attributes = Self(unsafe { attributes.assume_init() });
        let all = &raw mut attributes.0;
        let mut none = MaybeUninit::uninit();
        // SAFETY: the call initialises the set it is given.
        unsafe { libc::sigemptyset(none.as_mut_ptr()) };
        // SAFETY: initialised above.
        let none = unsafe { none.assume_init() };
        let mut pipe = none;
        // SAFETY: the set is initialised and the signal exists.
        unsafe { libc::sigaddset(&raw mut pipe, libc::SIGPIPE) };
        // SAFETY: the attributes and the sets are initialised.
        check(unsafe { libc::posix_spawnattr_setsigmask(all, &raw const none) })?;
        // SAFETY: the same.
        check(unsafe { libc::posix_spawnattr_setsigdefault(all, &raw const pipe) })?;
        let mut flags = libc::POSIX_SPAWN_SETSIGMASK | libc::POSIX_SPAWN_SETSIGDEF;
        if own_group {
            flags |= libc::POSIX_SPAWN_SETPGROUP;
            // SAFETY: the attributes are initialised; 0 makes the child the leader of a new group.
            check(unsafe { libc::posix_spawnattr_setpgroup(all, 0) })?;
        }
        let flags = libc::c_short::try_from(flags).map_err(io::Error::other)?;
        // SAFETY: the attributes are initialised.
        check(unsafe { libc::posix_spawnattr_setflags(all, flags) })?;
        Ok(attributes)
    }
}

impl Drop for Attributes {
    fn drop(&mut self) {
        // SAFETY: the value was initialised and is not used after this.
        unsafe { libc::posix_spawnattr_destroy(&raw mut self.0) };
    }
}

pub(super) fn parent_link() -> io::Result<LinkEnds> {
    let [messages, bytes_in, bytes_out] = CHILD_FDS.map(take_inherited);
    Ok(LinkEnds {
        messages: Channel::new(messages?),
        bytes_out: bytes_out?,
        bytes_in: bytes_in?,
    })
}

fn take_inherited(fd: RawFd) -> io::Result<PipeEnd> {
    // SAFETY: `fcntl` with `F_GETFD` only tells whether the descriptor is open.
    if unsafe { libc::fcntl(fd, libc::F_GETFD) } < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the descriptor is open, and it is ours: the parent made it for this process, nothing
    // else in it knows the number, and `parent_link` runs once.
    let fd = unsafe { OwnedFd::from_raw_fd(fd) };
    // A child of this process must not hold the link open.
    fcntl_setfd(&fd, rustix::io::FdFlags::CLOEXEC)?;
    PipeEnd::new(fd)
}
