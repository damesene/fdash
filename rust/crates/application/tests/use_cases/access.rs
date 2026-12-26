//! No use case acts without asking the `AccessPolicy` (A3). Each runs under a policy that refuses everything
//! and must be refused or show nothing, and runs under the policy of v1, which allows everything; the policy
//! must have been asked both times.

use fdash_application::testing::FixedAccessPolicy;
use fdash_application::use_cases::UseCases;
use fdash_domain::{DomainErrorCode, UserIdentity};
use futures_util::future::BoxFuture;

use super::access_probes::{Probe as _, Seen};
use super::access_seeds::seeded;

type Named<'a> = (&'static str, BoxFuture<'a, Seen>);

/// A probe of every use case. `UseCases` is taken apart without `..`, so one that is missing here, or
/// has no `Probe`, does not compile.
macro_rules! probes {
    ($($name:ident),+ $(,)?) => {
        fn probes<'a>(use_cases: &'a UseCases, owner: &'a UserIdentity) -> Vec<Named<'a>> {
            let UseCases { $($name),+ } = use_cases;
            vec![$((stringify!($name), $name.probe(owner))),+]
        }
    };
}

probes! {
    list_roots,
    get_root,
    list_mount_providers,
    open_mount,
    list_directory,
    list_directory_parts,
    stat_entry,
    read_content,
    get_settings,
    update_settings,
    get_user_data,
    save_user_document,
    save_user_data_item,
    delete_user_data_item,
    prepare_plan,
    get_plan,
    discard_plan,
    submit_plan,
    list_jobs,
    get_job,
    cancel_job,
    answer_job,
    resume_job,
    retry_job,
    discard_job,
    clear_finished_jobs,
    create_draft,
    add_to_draft,
    paste_draft,
    start_draft,
    upload_file,
    create_upload_job,
    send_upload_file,
    create_download_job,
    open_download,
    list_plugins,
    enable_plugin,
    disable_plugin,
    stage_plugin_install,
    confirm_plugin_install,
    remove_plugin,
    cancel_plugin_change,
    list_plugin_repositories,
    refresh_plugin_repository,
    download_plugin,
    invoke_plugin_command,
    start_plugin_task,
    open_plugin_screen,
    send_screen_messages,
    close_plugin_screen,
    use_plugin_data,
    compute_plugin_column,
    get_file_hints,
    read_rendition,
    submit_plugin_form,
    cancel_plugin_form,
    get_job_report,
    read_plugin_asset,
    create_file_url,
    read_content_by_capability,
    create_text_url,
    read_text_lines,
    read_text_matches,
    list_plugin_settings,
    get_plugin_settings,
    update_plugin_settings,
    get_restart_state,
    request_restart,
    cancel_restart,
}

/// What each use case showed, each asked in a core of its own, and whether it asked the policy.
fn seen_under(policy: fn() -> FixedAccessPolicy) -> Vec<(&'static str, Seen, bool)> {
    let owner = UserIdentity::owner();
    let mut seen = Vec::new();
    loop {
        let test = seeded(policy());
        let mut probes = probes(&test.use_cases, &owner).into_iter();
        let Some((name, probe)) = probes.nth(seen.len()) else {
            return seen;
        };
        let shown = test.run(probe);
        seen.push((name, shown, !test.core.access.checks.is_empty()));
    }
}

#[test]
fn every_use_case_refuses_or_hides_everything_under_a_policy_that_denies_all() {
    for (name, seen, asked) in seen_under(FixedAccessPolicy::deny) {
        let hides = match &seen {
            Seen::Refused(error) => error.code == DomainErrorCode::PermissionDenied,
            Seen::Nothing => true,
            Seen::Allowed => false,
        };
        assert!(hides, "{name}: {seen:?}");
        assert!(asked, "{name} did not ask the policy");
    }
}

#[test]
fn every_use_case_works_under_the_policy_that_allows_all() {
    for (name, seen, asked) in seen_under(FixedAccessPolicy::allow) {
        assert!(matches!(seen, Seen::Allowed), "{name}: {seen:?}");
        assert!(asked, "{name} did not ask the policy");
    }
}
