//! Counterpart of `PLUGIN_RPC_ERRORS` in `packages/contracts/src/plugins/runtime-envelope.ts`, by name.

pub const INVALID_REQUEST: i64 = -32_600;
pub const METHOD_NOT_FOUND: i64 = -32_601;
pub const INVALID_PARAMS: i64 = -32_602;
pub const INTERNAL_ERROR: i64 = -32_603;
pub const PLUGIN_ERROR: i64 = -32_000;
pub const CANCELLED: i64 = -32_800;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::PLUGIN_RPC_ERRORS;

    #[test]
    fn are_those_of_the_contracts() {
        let own = [
            ("invalidRequest", INVALID_REQUEST),
            ("methodNotFound", METHOD_NOT_FOUND),
            ("invalidParams", INVALID_PARAMS),
            ("internalError", INTERNAL_ERROR),
            ("pluginError", PLUGIN_ERROR),
            ("cancelled", CANCELLED),
        ];
        assert!(own.iter().all(|own| PLUGIN_RPC_ERRORS.contains(own)));
    }
}
