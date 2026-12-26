//! What a new version of a file could not take over from the old one.

/// Something of a file besides its content.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum NotCarried {
    /// The user or the group it belongs to.
    Owner,
    /// Mode bits or an access list.
    Permissions,
    ExtendedAttributes,
    /// Alternate data streams.
    Streams,
    /// Hidden, system and the like, with the creation time.
    Attributes,
}
