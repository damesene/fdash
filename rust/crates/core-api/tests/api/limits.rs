//! Counterpart of `packages/core-api/src/handlers/shared-limits.test.ts`: limits the application and the
//! contracts both declare (the application may not use the contracts). core-api sees both and keeps them
//! equal, so a request the contract accepts is never refused by the use case.

use fdash_application::use_cases;

#[test]
fn a_request_may_hold_as_many_hint_items_as_the_contract_allows() {
    let limit = u64::try_from(use_cases::MAX_FILE_HINTS);
    assert_eq!(limit, Ok(fdash_contracts::MAX_FILE_HINTS));
}
