//! No counterpart: the Node core has no limit for what a process makes it keep.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use fdash_application::ports::Held;

/// Most memory for what the other side of a link has sent and nobody has handled yet: a little less than 128 streams
/// that nobody reads. Credit limits each stream, but a plugin could open any number of them to fill the memory of
/// the core, or send messages faster than they are handled.
pub(super) const MAX_HELD: usize = 256 << 20;
/// What a message counts besides its content: its place in the queue, or the work it asked for while that is done.
const MESSAGE_COST: usize = 1 << 10;
/// What the values of a message take once it is read, by the byte each begins with: an entry, and a list or
/// an object, whose first entries have room of their own. Measured in lists of a million items, no value took more
/// than it counts here with its text: `0` 33 bytes, `[0]` 177, `{"a":0}` 111, an object with five fields 401.
const ENTRY_COST: usize = 64;
const GROUP_COST: usize = 128;

/// How often a full link looks whether there is room, and how often in vain before it gives up (10 s): longer than
/// `SQLite` waits for a lock.
const ROOM_CHECK: Duration = Duration::from_millis(100);
const VAIN_CHECKS: usize = 100;

/// What a link holds, in bytes.
#[derive(Debug, Clone, Default)]
pub(super) struct LinkMemory(Arc<AtomicUsize>);

impl LinkMemory {
    /// Adds `bytes` for which [`Self::wait_for_room`] found room, or what a parent sends, which needs none. Only the
    /// thread that reads the link adds, so that is still there.
    pub(super) fn add(&self, bytes: usize) -> Held {
        Held::new(&self.0, bytes)
    }

    /// Whether `bytes` more have room. Waits for it as long as what is there gets less: a process that says much in a
    /// short time is slowed down, and only one whose messages and streams nobody will ever handle is ended.
    /// `pause` waits, and answers whether to go on without room: only what is left of a link that has ended may do
    /// that, and it goes over the limit then.
    pub(super) fn wait_for_room(&self, bytes: usize, pause: impl Fn(Duration) -> bool) -> bool {
        let (mut before, mut in_vain) = (self.bytes(), 0);
        while before.saturating_add(bytes) > MAX_HELD {
            if in_vain == VAIN_CHECKS {
                return false;
            }
            if pause(ROOM_CHECK) {
                break;
            }
            let now = self.bytes();
            in_vain = if now < before { 0 } else { in_vain + 1 };
            before = now;
        }
        true
    }

    pub(super) fn bytes(&self) -> usize {
        self.0.load(Ordering::Relaxed)
    }
}

/// What a message counts, estimated before it is read: a few of its bytes can become a hundred. The error says
/// that it is too large by itself, and what the user can do: only a plan of very many items gets so large.
pub(super) fn message_cost(text: &str) -> Result<usize, String> {
    let memory = message_memory(text);
    if memory > MAX_HELD {
        let (length, most) = (text.len(), MAX_HELD >> 20);
        return Err(format!(
            "A message of {length} bytes is too large, because its values would take more than {most} MiB: \
             select fewer items"
        ));
    }
    Ok(memory)
}

/// The same for a message without a limit of its own.
pub(super) fn message_memory(text: &str) -> usize {
    let (mut memory, mut in_text, mut escaped) = (MESSAGE_COST + text.len(), false, false);
    for byte in text.bytes() {
        if in_text {
            in_text = escaped || byte != b'"';
            escaped = !escaped && byte == b'\\';
            continue;
        }
        memory += match byte {
            b'"' => {
                in_text = true;
                0
            }
            b',' => ENTRY_COST,
            b'[' | b'{' => GROUP_COST,
            _ => 0,
        };
    }
    memory
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_counts_its_values_but_not_what_its_texts_look_like() {
        let empty = message_memory("");
        for (text, values) in [
            ("[1,2]", GROUP_COST + ENTRY_COST),
            (r#"{"a":[]}"#, 2 * GROUP_COST),
            (r#""[,{""#, 0),
            (r#"["\",","\\",[]]"#, 2 * GROUP_COST + 2 * ENTRY_COST),
        ] {
            assert_eq!(message_memory(text), empty + text.len() + values, "{text}");
        }
    }

    #[test]
    fn what_is_dropped_makes_room() {
        let memory = LinkMemory::default();
        let has_room = |bytes| memory.wait_for_room(bytes, |_| false);
        let half = memory.add(MAX_HELD / 2);
        assert!(has_room(MAX_HELD / 2));
        let other = memory.add(MAX_HELD / 2);
        assert!(!has_room(1));
        drop(half);
        assert!(has_room(1));
        drop(other);
        assert_eq!(memory.bytes(), 0);
    }

    #[test]
    fn a_full_link_waits_as_long_as_it_gets_emptier() {
        let memory = LinkMemory::default();
        let many = VAIN_CHECKS * 3;
        let held = (0..many).map(|_| memory.add(MAX_HELD / many));
        let held = std::cell::RefCell::new(held.collect::<Vec<_>>());
        let pauses = std::cell::Cell::new(0_usize);
        // Something is handled at every second look.
        let has_room = memory.wait_for_room(MAX_HELD, |_| {
            pauses.set(pauses.get() + 1);
            if pauses.get().is_multiple_of(2) {
                held.borrow_mut().pop();
            }
            false
        });
        assert!(has_room);
        assert_eq!((memory.bytes(), pauses.get()), (0, 2 * many));
    }

    #[test]
    fn a_full_link_gives_up_when_nothing_is_handled_or_it_is_told_to() {
        let memory = LinkMemory::default();
        let _held = memory.add(MAX_HELD);
        for (goes_on, expected) in [(true, 1), (false, VAIN_CHECKS)] {
            let pauses = std::cell::Cell::new(0_usize);
            let has_room = memory.wait_for_room(1, |_| {
                pauses.set(pauses.get() + 1);
                goes_on
            });
            assert_eq!(has_room, goes_on);
            assert_eq!(pauses.get(), expected);
        }
    }

    #[test]
    fn a_message_that_is_too_large_by_itself_says_so() {
        let text = format!("[{}0]", "0,".repeat(MAX_HELD / ENTRY_COST));
        let message = "A message of 8388611 bytes is too large, because its values would take more than 256 MiB: select fewer items";
        assert_eq!(message_cost(&text), Err(message.to_owned()));
        assert_eq!(message_cost("1"), Ok(MESSAGE_COST + 1));
    }
}
