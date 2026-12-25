//! The lists and limits that the domain has for itself are those of the contracts. The values are written by
//! `tooling/rust-codegen/src/vectors/shared-values.ts`.

use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainErrorCode, JobStatus, MAX_DOWNLOAD_ITEMS,
    MAX_DRAFT_SOURCES, MAX_LABEL_NAMES, MAX_TEMPLATE_OPERATIONS, MAX_UPLOAD_ITEMS, PluginStatus,
    RenditionFormat,
};
use fdash_json::Json;

use crate::calls::replay;
use crate::write::ToJson;

#[test]
fn lists_and_limits_follow_the_contracts() {
    replay("shared-values.jsonl", |name, _| shared(name));
}

fn shared(name: &str) -> Json {
    match name {
        "errorCodes" => DomainErrorCode::ALL.json(),
        "conflictPolicies" => ConflictPolicy::ALL.json(),
        "conflictResolutions" => ConflictResolution::ALL.json(),
        "jobStatuses" => JobStatus::ALL.json(),
        "pluginStatuses" => PluginStatus::ALL.json(),
        "renditionFormats" => RenditionFormat::ALL.json(),
        "maxLabelNames" => MAX_LABEL_NAMES.json(),
        "maxPlanSources" => {
            // Every list of items that a request may bring has the one limit of the plan routes.
            let limits = [
                MAX_TEMPLATE_OPERATIONS,
                MAX_UPLOAD_ITEMS,
                MAX_DOWNLOAD_ITEMS,
            ];
            assert_eq!(limits, [MAX_DRAFT_SOURCES; 3]);
            MAX_DRAFT_SOURCES.json()
        }
        _ => panic!("unknown value {name}"),
    }
}
