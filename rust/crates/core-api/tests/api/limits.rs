//! Counterpart of `packages/core-api/src/handlers/shared-limits.test.ts`: limits the application and the
//! contracts both declare (the application may not use the contracts). core-api sees both and keeps them
//! equal, so a request the contract accepts is never refused by the use case.

use fdash_application::{renditions, use_cases};

#[test]
fn a_request_may_hold_as_many_hint_items_as_the_contract_allows() {
    let limit = u64::try_from(use_cases::MAX_FILE_HINTS);
    assert_eq!(limit, Ok(fdash_contracts::MAX_FILE_HINTS));
}

#[test]
fn a_rendition_token_lives_as_long_as_the_contract_says() {
    let given = [renditions::TOKEN_LIFE_MS, renditions::TOKEN_STEP_MS].map(u64::try_from);
    let declared = [
        fdash_contracts::RENDITION_TOKEN_LIFE_MS,
        fdash_contracts::RENDITION_TOKEN_STEP_MS,
    ];
    assert_eq!(given, declared.map(Ok));
}
