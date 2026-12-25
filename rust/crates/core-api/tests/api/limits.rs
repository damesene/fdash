//! Limits the application and the contracts both declare (the application may not use the contracts).
//! core-api sees both and keeps them equal, so a request the contract accepts is never refused by the use
//! case.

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

#[test]
fn the_input_of_a_task_is_limited_as_the_contract_tells_plugins() {
    let given = [
        use_cases::MAX_TASK_INPUT_BYTES,
        use_cases::MAX_TASK_INPUT_LEVELS,
    ];
    let declared = [
        fdash_contracts::TASK_INPUT_MAX_BYTES,
        fdash_contracts::CHECKED_JSON_MAX_DEPTH,
    ];
    assert_eq!(given.map(u64::try_from), declared.map(Ok));
}
