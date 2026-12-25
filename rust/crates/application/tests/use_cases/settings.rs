//! Changes of personal settings and their events.

use fdash_application::testing::{FixedAccessPolicy, TestCore};
use fdash_application::{CoreEvent, UserSettingsPatch};
use fdash_domain::{DomainErrorCode, UserIdentity};

use super::plugin_core::code;

#[test]
fn announces_a_change_with_its_new_revision_and_nothing_for_a_refused_one() {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let (use_cases, owner) = (core.use_cases(), UserIdentity::owner());
    let update = |show_hidden| {
        let patch = UserSettingsPatch {
            show_hidden: Some(show_hidden),
            ..UserSettingsPatch::default()
        };
        core.run(use_cases.update_settings.execute(&owner, &patch, 0))
    };
    let updated = update(true).unwrap();
    assert!(updated.value.show_hidden);
    let read = core.run(use_cases.get_settings.execute(&owner)).unwrap();
    assert_eq!(read, updated);
    let changed = CoreEvent::SettingsChanged {
        user_id: owner.id.clone(),
        revision: updated.revision,
    };
    assert_eq!(core.events.events.take(), [changed]);
    assert_eq!(code(&update(false)), Some(DomainErrorCode::Conflict));
    assert!(core.events.events.is_empty());
}
