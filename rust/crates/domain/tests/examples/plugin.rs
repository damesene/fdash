//! The ids of plugins and the changes of their status.

use fdash_domain::{DomainErrorCode, Plugin, PluginId, PluginSource, PluginStatus};

fn plugin(status: PluginStatus, reason: Option<&str>) -> Plugin {
    Plugin {
        id: PluginId::parse("acme-zip").expect("a valid id"),
        version: "1.0.0".to_owned(),
        source: PluginSource::Installed,
        status,
        reason: reason.map(str::to_owned),
    }
}

#[test]
fn accepts_manifest_ids_and_refuses_everything_usable_as_a_path_or_a_prefix_separator() {
    assert!(PluginId::parse("movie-organizer").is_ok());
    assert!(PluginId::parse("7zip").is_ok());
    let too_long = "x".repeat(65);
    for bad in ["", "-zip", "Zip", "acme.zip", "a/b", "a:b", &too_long] {
        assert!(PluginId::parse(bad).is_err(), "{bad}");
    }
}

#[test]
fn only_an_enabled_plugin_may_run() {
    for status in PluginStatus::ALL {
        let expected = *status == PluginStatus::Enabled;
        assert_eq!(plugin(*status, None).is_active(), expected, "{status}");
    }
}

#[test]
fn enables_a_disabled_or_auto_disabled_plugin_and_forgets_the_reason() {
    for status in [
        PluginStatus::Enabled,
        PluginStatus::Disabled,
        PluginStatus::AutoDisabled,
    ] {
        let enabled = plugin(status, Some("why")).enable();
        assert_eq!(enabled, Ok(plugin(PluginStatus::Enabled, None)), "{status}");
    }
}

#[test]
fn refuses_to_enable_a_failed_plugin_and_names_its_reason() {
    let reason = "requires plugin API ^0.2.0";
    let refused = plugin(PluginStatus::Failed, Some(reason)).enable();
    let error = refused.expect_err("a failed plugin stays failed");
    assert_eq!(error.code, DomainErrorCode::Conflict);
    assert!(error.message.contains(reason));
}

#[test]
fn disables_enabled_and_auto_disabled_plugins_and_keeps_failed_ones_as_they_are() {
    let disabled = plugin(PluginStatus::Disabled, Some("Disabled by the owner"));
    assert_eq!(plugin(PluginStatus::Enabled, None).disable(), disabled);
    let crashed = plugin(PluginStatus::AutoDisabled, Some("crashed"));
    assert_eq!(crashed.disable(), disabled);
    for (status, reason) in [
        (PluginStatus::Failed, "bad"),
        (PluginStatus::Disabled, "earlier"),
    ] {
        let kept = plugin(status, Some(reason));
        assert_eq!(kept.clone().disable(), kept);
    }
}

#[test]
fn auto_disables_only_an_enabled_plugin() {
    let crashes = "3 crashes".to_owned();
    let stopped = plugin(PluginStatus::Enabled, None).auto_disable(crashes.clone());
    assert_eq!(
        stopped,
        plugin(PluginStatus::AutoDisabled, Some("3 crashes"))
    );
    let disabled = plugin(PluginStatus::Disabled, Some("owner"));
    assert_eq!(disabled.clone().auto_disable(crashes), disabled);
}

#[test]
fn marks_any_plugin_failed_with_the_reason() {
    let failed = plugin(PluginStatus::Failed, Some("missing capability"));
    for status in PluginStatus::ALL {
        let marked = plugin(*status, None).fail("missing capability".to_owned());
        assert_eq!(marked, failed, "{status}");
    }
}
