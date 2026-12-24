//! No counterpart: the Node core has no limit for what a process makes it keep.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use fdash_application::ports::Held;

/// Most memory for what the other side of a link has sent and nobody has handled yet: a little less than 128 streams
/// that nobody reads. Credit limits each stream, but a plugin could open any number of them to fill the memory of
/// the core, or send messages faster than they are handled.
pub(super) const MAX_HELD: usize = 256 << 20;
/// What a message counts besides its content: its place in the queue, or the work it asked for while that is done.
const MESSAGE_COST: usize = 1 << 10;
/// What the values of a message take once it is read, by the byte each begins with: an entry, and a list or
/// an object, whose first entries have room of their own.
const ENTRY_COST: usize = 64;
const GROUP_COST: usize = 128;

/// What a link holds, in bytes.
#[derive(Debug, Clone, Default)]
pub(super) struct LinkMemory(Arc<AtomicUsize>);

impl LinkMemory {
    /// Adds `bytes`, or refuses them when they are more than [`MAX_HELD`] with what is there.
    pub(super) fn hold(&self, bytes: usize) -> Option<Held> {
        let held = Held::new(&self.0, bytes);
        (self.bytes() <= MAX_HELD).then_some(held)
    }

    /// Adds a message, before it is read: a few of its bytes can become a hundred.
    pub(super) fn hold_message(&self, text: &str) -> Option<Held> {
        self.hold(message_memory(text))
    }

    pub(super) fn bytes(&self) -> usize {
        self.0.load(Ordering::Relaxed)
    }
}

fn message_memory(text: &str) -> usize {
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
        let half = memory.hold(MAX_HELD / 2).expect("room");
        let other = memory.hold(MAX_HELD / 2).expect("room");
        assert!(memory.hold(1).is_none());
        assert!(memory.hold_message("1").is_none());
        drop(half);
        assert!(memory.hold_message("1").is_some());
        drop(other);
        assert_eq!(memory.bytes(), 0);
    }
}
