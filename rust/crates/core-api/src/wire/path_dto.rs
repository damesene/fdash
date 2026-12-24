//! Counterpart of `packages/core-api/src/wire/path-dto.ts`.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use fdash_contracts::{MountDto, PathSegmentBytes, PathSegmentDto, VfsPathDto};
use fdash_domain::{
    DomainError, DomainErrorCode, EntryName, MountSpec, ProviderId, RootId, VfsPath,
};
use fdash_json::WireText;

/// Domain path to wire and storage form (ADR-0004). A name is a text when it is valid UTF-8, `{ bytes }`
/// (base64 of the raw bytes) otherwise.
pub fn to_path_dto(path: &VfsPath) -> VfsPathDto {
    VfsPathDto {
        root_id: path.root_id().to_string(),
        mount: path.mount().map(|mount| {
            Box::new(MountDto {
                source: Box::new(to_path_dto(&mount.source)),
                provider_id: mount.provider_id.to_string(),
            })
        }),
        segments: path.segments().iter().map(to_segment_dto).collect(),
    }
}

pub fn to_segment_dto(name: &EntryName) -> PathSegmentDto {
    match name.as_str() {
        Some(text) => PathSegmentDto::Text(text.into()),
        None => PathSegmentDto::Bytes(PathSegmentBytes {
            bytes: STANDARD.encode(name.as_bytes()),
        }),
    }
}

/// Checks a wire path with the domain rules (names, nesting limit, root id pattern).
pub fn from_path_dto(dto: &VfsPathDto) -> Result<VfsPath, DomainError> {
    let root_id = RootId::parse(&dto.root_id)?;
    let root = match &dto.mount {
        None => VfsPath::root(root_id),
        Some(mount) => VfsPath::mount_root(MountSpec {
            source: from_path_dto(&mount.source)?,
            provider_id: ProviderId::parse(&mount.provider_id)?,
        })?,
    };
    Ok(root.with_segments(segments_from_dto(&dto.segments)?))
}

pub fn paths_from_dto(paths: &[VfsPathDto]) -> Result<Vec<VfsPath>, DomainError> {
    paths.iter().map(from_path_dto).collect()
}

/// Names one below the other, as in a path.
pub fn segments_from_dto(segments: &[PathSegmentDto]) -> Result<Vec<EntryName>, DomainError> {
    segments.iter().map(from_segment_dto).collect()
}

/// One name, one wire form (G43): a text must be well-formed Unicode, and `{ bytes }` must not be valid
/// UTF-8 (that name is sent as a text). Anything else is `INVALID_NAME`, so two spellings never name one
/// file.
pub fn from_segment_dto(segment: &PathSegmentDto) -> Result<EntryName, DomainError> {
    let refused = |message| Err(DomainError::new(DomainErrorCode::InvalidName, message));
    match segment {
        PathSegmentDto::Text(text) => match text.as_str() {
            Some(text) => EntryName::parse(text),
            None => refused("A name string must be well-formed Unicode; send { bytes } instead"),
        },
        PathSegmentDto::Bytes(PathSegmentBytes { bytes }) => {
            let Ok(bytes) = STANDARD.decode(bytes) else {
                return refused("Name bytes must be canonical base64");
            };
            let name = EntryName::from_bytes(&bytes)?;
            if name.has_escaped_bytes() {
                Ok(name)
            } else {
                refused("A valid UTF-8 name must be sent as a string")
            }
        }
    }
}

/// A text the domain keeps as Unicode (an id, a step ref): none that a core makes holds a lone surrogate.
pub fn plain_text(text: &WireText) -> Result<String, DomainError> {
    let plain = text.as_str().map(str::to_owned);
    plain.ok_or_else(|| {
        let message = "An id must be well-formed Unicode";
        DomainError::new(DomainErrorCode::ValidationError, message)
    })
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract as _, PathSegmentBytes, PathSegmentDto, VfsPathDto, Wire as _};
    use fdash_domain::{DomainErrorCode, EntryName, MountSpec, ProviderId, VfsPath};
    use fdash_json::{Json, WireText};

    use super::{from_path_dto, from_segment_dto, to_path_dto};

    fn read(text: &str) -> VfsPathDto {
        VfsPathDto::parse(Json::parse(text).unwrap()).unwrap()
    }

    fn bytes(base64: &str) -> PathSegmentDto {
        PathSegmentDto::Bytes(PathSegmentBytes {
            bytes: base64.to_owned(),
        })
    }

    #[test]
    fn utf8_names_are_texts_and_other_names_bytes() {
        let odd = EntryName::from_bytes(b"a\xff").unwrap();
        let path = VfsPath::parse_text("/media/a%3Ab").unwrap().child(&odd);
        assert_eq!(
            to_path_dto(&path).to_json_text(),
            r#"{"rootId":"media","segments":["a:b",{"bytes":"Yf8="}]}"#
        );
    }

    #[test]
    fn any_byte_name_in_nested_mounts_survives_the_wire() {
        let every_byte: Vec<u8> = (1..=255).filter(|byte| *byte != b'/').collect();
        let names = every_byte.chunks(3).map(EntryName::from_bytes);
        let names = names.collect::<Result<Vec<_>, _>>().unwrap();
        let mut path = VfsPath::parse_text("/media").unwrap();
        for _ in 0..3 {
            let mount = MountSpec {
                source: path.descendant(&names),
                provider_id: ProviderId::parse("acme-zip.zip").unwrap(),
            };
            path = VfsPath::mount_root(mount).unwrap().descendant(&names);
        }
        let wire = read(&to_path_dto(&path).to_json_text());
        assert_eq!(from_path_dto(&wire).unwrap(), path);
    }

    #[test]
    fn names_and_mounts_the_domain_forbids_are_refused() {
        for text in [
            r#"{"rootId":"media","segments":[".."]}"#,
            r#"{"rootId":"media","segments":[{"bytes":"AA=="}]}"#,
            r#"{"rootId":"media","mount":{"source":{"rootId":"media","segments":[]},"providerId":"a.b"},"segments":[]}"#,
        ] {
            assert!(from_path_dto(&read(text)).is_err(), "{text}");
        }
    }

    #[test]
    fn a_name_has_exactly_one_wire_form() {
        assert!(from_segment_dto(&bytes("Yf8=")).is_ok());
        let lone_surrogate = WireText::from_utf16(&[0x61, 0xdcff]);
        for refused in [
            PathSegmentDto::Text(lone_surrogate),
            bytes("YWJj"), // "abc", which is a text
            bytes("Yf9="), // the bytes of Yf8=, not canonical
            bytes("Yf8"),
        ] {
            let error = from_segment_dto(&refused).unwrap_err();
            assert_eq!(error.code, DomainErrorCode::InvalidName);
        }
    }
}
