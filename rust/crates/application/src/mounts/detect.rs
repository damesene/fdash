//! Counterpart of `packages/application/src/mounts/detect-vfs-providers.ts`.

use fdash_domain::EntryName;

use crate::plugins::{FileSignature, VfsProviderDeclaration};

/// How many leading bytes of a file detection needs for the given declarations.
pub fn signature_length(declarations: &[VfsProviderDeclaration]) -> usize {
    let signatures = declarations.iter().flat_map(|known| &known.signatures);
    let ends = signatures.map(|signature| signature.offset.saturating_add(signature.bytes.len()));
    ends.max().unwrap_or(0)
}

/// Providers that can open a file, split by how they may be offered (brief 8.6).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DetectedVfsProviders {
    /// Enter opens the file with the first of these: the extension matches and, when the provider
    /// declares signatures, one of them matches too (a `.zip` that is not a zip is excluded).
    /// Signature matches rank first, then declaration order.
    pub on_enter: Vec<VfsProviderDeclaration>,
    /// Offered only under "Open as": the signature matches but the extension does not, for example a
    /// `.docx`, `.epub` or `.jar`, which are zip files a user rarely wants to browse.
    pub open_as: Vec<VfsProviderDeclaration>,
}

/// Pure: the caller reads `head` (the first [`signature_length`] bytes) through the file's provider.
pub fn detect_vfs_providers(
    file_name: &EntryName,
    head: &[u8],
    declarations: Vec<VfsProviderDeclaration>,
) -> DetectedVfsProviders {
    let name = file_name.to_text().to_string_lossy().to_lowercase();
    let mut detected = DetectedVfsProviders::default();
    for declaration in declarations {
        let extensions = &declaration.extensions;
        let by_extension = extensions
            .iter()
            .any(|extension| name.ends_with(extension) && name != *extension);
        let signatures = &declaration.signatures;
        let by_signature = signatures.iter().any(|signature| matches(signature, head));
        if !signatures.is_empty() && !by_signature {
            continue;
        }
        if by_extension {
            detected.on_enter.push(declaration);
        } else if by_signature {
            detected.open_as.push(declaration);
        }
    }
    // Whoever declares signatures and is here has matched one.
    let on_enter = &mut detected.on_enter;
    on_enter.sort_by_key(|declaration| declaration.signatures.is_empty());
    detected
}

fn matches(signature: &FileSignature, head: &[u8]) -> bool {
    let rest = head.get(signature.offset..);
    rest.is_some_and(|rest| rest.starts_with(&signature.bytes))
}

#[cfg(test)]
mod tests {
    use fdash_domain::{EntryName, ProviderId};

    use super::{DetectedVfsProviders, detect_vfs_providers, signature_length};
    use crate::plugins::{FileSignature, VfsProviderDeclaration};

    const ZIP_HEAD: &[u8] = b"PK\x03\x04\0";

    fn declaration(id: &str, extensions: &[&str], signature: &[u8]) -> VfsProviderDeclaration {
        let signature = (!signature.is_empty()).then(|| FileSignature {
            offset: 0,
            bytes: signature.to_vec(),
        });
        VfsProviderDeclaration {
            provider_id: ProviderId::parse(id).unwrap(),
            plugin_id: id.split('.').next().unwrap().to_owned(),
            label: id.into(),
            extensions: extensions.iter().map(|&text| text.to_owned()).collect(),
            signatures: signature.into_iter().collect(),
        }
    }

    fn zip() -> VfsProviderDeclaration {
        declaration("acme.zip", &[".zip", ".cbz"], b"PK\x03\x04")
    }

    fn tar() -> VfsProviderDeclaration {
        declaration("acme.tar", &[".tar", ".tar.gz"], b"")
    }

    fn sniffer() -> VfsProviderDeclaration {
        declaration("other.any", &[], b"PK")
    }

    fn detect(name: &str, head: &[u8], known: &[VfsProviderDeclaration]) -> DetectedVfsProviders {
        detect_vfs_providers(&EntryName::parse(name).unwrap(), head, known.to_vec())
    }

    #[test]
    fn opens_on_enter_only_when_the_extension_matches_signature_matches_first() {
        let zip_like = declaration("other.zip", &[".zip"], b"");
        let found = detect("A.ZIP", ZIP_HEAD, &[zip_like.clone(), zip(), sniffer()]);
        assert_eq!(found.on_enter, [zip(), zip_like]);
        let found = detect("x.tar.gz", b"", &[zip(), tar()]);
        assert_eq!(found.on_enter, [tar()]);
    }

    #[test]
    fn offers_a_signature_only_match_under_open_as_never_on_enter() {
        let found = detect("report.docx", ZIP_HEAD, &[zip()]);
        assert_eq!((found.on_enter, found.open_as), (vec![], vec![zip()]));
    }

    #[test]
    fn rejects_a_file_with_the_extension_but_the_wrong_signature() {
        let found = detect("fake.zip", &[1, 2, 3, 4], &[zip()]);
        assert_eq!(found, DetectedVfsProviders::default());
    }

    #[test]
    fn does_not_treat_a_file_named_only_like_the_extension_as_a_match() {
        assert_eq!(detect(".tar", b"", &[tar()]).on_enter, []);
    }

    #[test]
    fn reads_only_as_many_bytes_as_the_signatures_need() {
        assert_eq!(signature_length(&[zip(), tar(), sniffer()]), 4);
        assert_eq!(signature_length(&[]), 0);
    }
}
