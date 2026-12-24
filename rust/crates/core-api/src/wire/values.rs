//! No counterpart: the unions of fixed texts are one type in TypeScript, here each side has its own.

use fdash_contracts as dto;
use fdash_domain as domain;

use super::numbers::{count_from_dto, count_to_dto};

/// Two functions between enums with the same variants. A variant that only one side has does not compile.
macro_rules! same_values {
    ($visible:vis $to:ident, $from:ident: $domain:ident = $dto:ident { $($variant:ident),+ $(,)? }) => {
        $visible fn $to(value: domain::$domain) -> dto::$dto {
            match value { $(domain::$domain::$variant => dto::$dto::$variant),+ }
        }

        $visible fn $from(value: dto::$dto) -> domain::$domain {
            match value { $(dto::$dto::$variant => domain::$domain::$variant),+ }
        }
    };
}
pub(super) use same_values;

same_values!(pub conflict_policy_to_dto, conflict_policy_from_dto: ConflictPolicy = ConflictPolicyDto {
    Ask, Overwrite, Skip, Rename, OverwriteIfNewer,
});

same_values!(pub conflict_resolution_to_dto, conflict_resolution_from_dto: ConflictResolution = ConflictResolutionDto {
    Overwrite, Skip, Rename,
});

same_values!(pub entry_kind_to_dto, entry_kind_from_dto: EntryKind = EntryKind {
    File, Directory, Symlink, Other,
});

same_values!(pub(super) name_charset_to_dto, name_charset_from_dto: NameCharset = NameRulesCharset {
    Posix, Windows,
});

same_values!(pub error_code_to_dto, error_code_from_dto: DomainErrorCode = ErrorCode {
    NotFound, AlreadyExists, PermissionDenied, OutsideRoot, NotADirectory, RootReadOnly, InvalidName,
    Cycle, NoSpace, IoError, Cancelled, Conflict, InvalidTransition, PluginError, ValidationError,
    Unsupported, WorkerCrashed, WorkerUnresponsive, ProtocolError, PlanExpired, UploadInterrupted,
    DownloadInterrupted,
});

same_values!(pub clipboard_mode_to_dto, clipboard_mode_from_dto: ClipboardMode = JobDraftTransferMode {
    Copy, Cut,
});

/// What a root can do, in answers and for a worker.
pub fn capabilities_to_dto(capabilities: &domain::RootCapabilities) -> dto::RootCapabilities {
    dto::RootCapabilities {
        writable: capabilities.writable,
        case_sensitive: capabilities.case_sensitive,
        supports_symlinks: capabilities.supports_symlinks,
        supports_posix_permissions: capabilities.supports_posix_permissions,
        name_rules: capabilities.name_rules.map(|rules| dto::NameRules {
            charset: name_charset_to_dto(rules.charset),
            requires_utf8: rules.requires_utf8,
            max_length: count_to_dto(rules.max_length),
        }),
    }
}

pub fn capabilities_from_dto(capabilities: &dto::RootCapabilities) -> domain::RootCapabilities {
    let rules = capabilities.name_rules.as_ref();
    domain::RootCapabilities {
        writable: capabilities.writable,
        case_sensitive: capabilities.case_sensitive,
        supports_symlinks: capabilities.supports_symlinks,
        supports_posix_permissions: capabilities.supports_posix_permissions,
        name_rules: rules.map(|rules| domain::NameRules {
            charset: name_charset_from_dto(rules.charset),
            requires_utf8: rules.requires_utf8,
            max_length: count_from_dto(rules.max_length),
        }),
    }
}
