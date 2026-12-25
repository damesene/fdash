//! What `wit-bindgen` makes of the interfaces in `packages/contracts/wit`. A plugin exports only what it contributes, so
//! every interface of a plugin is a world of its own with its own macro; `wit-component` joins the worlds a plugin uses.

/// The host's interfaces and the shared types.
pub mod host {
    wit_bindgen::generate!({
        inline: "
            package fdash:sdk-host;
            world host {
                import fdash:plugin/log@0.5.0;
                import fdash:plugin/kv@0.5.0;
                import fdash:plugin/settings@0.5.0;
                import fdash:plugin/source@0.5.0;
                import fdash:plugin/files@0.5.0;
                import fdash:plugin/outputs@0.5.0;
                import fdash:plugin/job@0.5.0;
                import fdash:plugin/http@0.5.0;
                import fdash:plugin/bytes@0.5.0;
            }
        ",
        path: "../contracts/wit",
        world: "fdash:sdk-host/host",
        generate_all,
    });
}

macro_rules! guest {
    ($module:ident, $package:literal, $world:literal) => {
        pub mod $module {
            wit_bindgen::generate!({
                inline: $package,
                path: "../contracts/wit",
                world: $world,
                with: { "fdash:plugin/types@0.5.0": crate::types },
                pub_export_macro: true,
            });
        }
    };
}

guest!(
    lifecycle,
    "package fdash:sdk-lifecycle; world sdk-lifecycle { export fdash:plugin/lifecycle@0.5.0; }",
    "fdash:sdk-lifecycle/sdk-lifecycle"
);
guest!(
    events,
    "package fdash:sdk-events; world sdk-events { export fdash:plugin/events@0.5.0; }",
    "fdash:sdk-events/sdk-events"
);
guest!(
    commands,
    "package fdash:sdk-commands; world sdk-commands { export fdash:plugin/commands@0.5.0; }",
    "fdash:sdk-commands/sdk-commands"
);
guest!(
    columns,
    "package fdash:sdk-columns; world sdk-columns { export fdash:plugin/columns@0.5.0; }",
    "fdash:sdk-columns/sdk-columns"
);
guest!(
    settings_validation,
    "package fdash:sdk-settings-validation; world sdk-settings-validation { export fdash:plugin/settings-validation@0.5.0; }",
    "fdash:sdk-settings-validation/sdk-settings-validation"
);
guest!(
    tasks,
    "package fdash:sdk-tasks; world sdk-tasks { export fdash:plugin/tasks@0.5.0; }",
    "fdash:sdk-tasks/sdk-tasks"
);
guest!(
    vfs,
    "package fdash:sdk-vfs; world sdk-vfs { export fdash:plugin/vfs@0.5.0; }",
    "fdash:sdk-vfs/sdk-vfs"
);
guest!(
    operations,
    "package fdash:sdk-operations; world sdk-operations { export fdash:plugin/operations@0.5.0; }",
    "fdash:sdk-operations/sdk-operations"
);
guest!(
    renditions,
    "package fdash:sdk-renditions; world sdk-renditions { export fdash:plugin/renditions@0.5.0; }",
    "fdash:sdk-renditions/sdk-renditions"
);
