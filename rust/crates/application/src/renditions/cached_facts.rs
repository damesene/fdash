//! What the cached renditions of a file tell about it: its placeholder and size.

use crate::ports::{CachedRendition, RenditionInfo};
use crate::use_cases::RenditionFacts;

/// The placeholder and source size of a file from its cached renditions at any size bucket (`edge`), the
/// asked bucket's first: so a viewer asking for a screen-sized rendition gets at once the placeholder the
/// list's thumbnail brought.
pub(crate) fn cached_facts<'a>(
    entries: impl IntoIterator<Item = (u32, &'a CachedRendition)>,
) -> RenditionFacts {
    let infos = entries.into_iter().filter_map(|(edge, entry)| match entry {
        CachedRendition::Ready { info, .. } => Some((edge, info)),
        CachedRendition::Failed { .. } => None,
    });
    infos.fold(RenditionFacts::default(), |known, (edge, info)| {
        known.or(facts_of(edge, info))
    })
}

/// What one rendition made for the bucket `edge` tells. A `ThumbHash` looks the same whatever size it came
/// from. The source size is what the plugin reported, else the size of a rendition smaller than its
/// bucket (a rendition is never enlarged, so it is the source's own).
pub(crate) fn facts_of(edge: u32, info: &RenditionInfo) -> RenditionFacts {
    let size = info.size;
    let is_whole = size.width.max(size.height) < edge;
    RenditionFacts {
        placeholder: info.placeholder.clone(),
        pixel_size: info.source_size.or_else(|| is_whole.then_some(size)),
    }
}

impl RenditionFacts {
    /// These facts, with those of `other` where they are missing.
    pub(crate) fn or(self, other: Self) -> Self {
        Self {
            placeholder: self.placeholder.or(other.placeholder),
            pixel_size: self.pixel_size.or(other.pixel_size),
        }
    }
}
