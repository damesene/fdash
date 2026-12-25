//! Which plans need a confirmation.

use std::collections::BTreeSet;

use fdash_domain::{ConflictPolicy, Operation, Plan, PlanOrigin};

use crate::support::{delete, mkdir, plan_id};

fn plan(origin: PlanOrigin, operations: Vec<Operation>) -> Plan {
    Plan {
        id: plan_id("p"),
        title: "t".into(),
        origin,
        operations,
        conflict_policy: ConflictPolicy::Ask,
    }
}

#[test]
fn requires_confirmation_for_every_plugin_plan() {
    let origin = PlanOrigin::Plugin {
        plugin_id: "x".to_owned(),
    };
    assert!(plan(origin, vec![mkdir("/media/a")]).requires_confirmation());
}

#[test]
fn requires_confirmation_for_core_plans_containing_a_delete_and_only_then() {
    let core = |operation| plan(PlanOrigin::Core, vec![operation]);
    assert!(!core(mkdir("/media/a")).requires_confirmation());
    assert!(core(delete("/media/a")).requires_confirmation());
}

#[test]
fn excluding_the_only_delete_drops_the_confirmation_requirement() {
    let operations = vec![delete("/media/a"), mkdir("/media/b")];
    let trimmed = plan(PlanOrigin::Core, operations).without(&BTreeSet::from([0]));
    assert_eq!(trimmed.operations, [mkdir("/media/b")]);
    assert!(!trimmed.requires_confirmation());
}
