//! The features that can be removed (ADR-0056): each is a crate in `rust/modules/`, named here and nowhere else.

use std::process::ExitCode;

use fdash_core_api::modules::{
    CoreModule, ModuleParts, ModuleProcess, ModuleRoute, ProcessFailure,
};

use crate::plugin::EXIT_CRASHED;
use crate::{EXIT_USAGE, fail};

/// One line for each module.
const MODULES: &[&CoreModule] = &[&fdash_plugin_repositories::MODULE];

/// Wires every module and answers their routes.
pub(crate) fn connect_modules(parts: &ModuleParts<'_>) -> Result<Vec<ModuleRoute>, String> {
    let mut routes = Vec::new();
    for module in MODULES {
        routes.extend((module.connect)(parts.clone())?);
    }
    Ok(routes)
}

/// The process of a module that this argument starts.
pub(crate) fn module_process(argument: &str) -> Option<&'static ModuleProcess> {
    let mut processes = MODULES.iter().filter_map(|module| module.process.as_ref());
    processes.find(|process| process.argument == argument)
}

pub(crate) fn run_module_process(process: &ModuleProcess) -> ExitCode {
    match (process.run)() {
        Ok(()) => ExitCode::SUCCESS,
        Err(ProcessFailure::Usage(reason)) => fail(EXIT_USAGE, &reason),
        Err(ProcessFailure::Broken(reason)) => fail(EXIT_CRASHED, &reason),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::sync::Arc;

    use fdash_adapters::process::ChildProcessLauncher;
    use fdash_application::plugins::PluginHostOffer;
    use fdash_application::testing::{FixedAccessPolicy, TestCore};
    use fdash_contracts::ROUTES;
    use fdash_core_api::is_core_route;
    use fdash_core_api::modules::ModuleParts;

    use super::{MODULES, connect_modules};

    /// The compiler cannot say it, because the core does not know the routes of modules.
    #[test]
    fn every_route_is_served_once() {
        let core = TestCore::new(FixedAccessPolicy::allow());
        let folder = tempfile::tempdir().unwrap();
        let parts = ModuleParts {
            state_dir: folder.path(),
            executable: "fdash-server",
            variable: &|_| None,
            launcher: Arc::new(ChildProcessLauncher::new("node".into(), Vec::new())),
            access: core.access.clone(),
            clock: core.clock.clone(),
            logger: core.logger.clone(),
            plugins: core.plugins.clone(),
            packages: core.packages.clone(),
            offer: PluginHostOffer {
                api_versions: Vec::new(),
                capabilities: Vec::new(),
            },
        };
        let routes = connect_modules(&parts).unwrap();
        for route in ROUTES {
            let of_modules = routes.iter().filter(|served| served.name() == route.name);
            let served = of_modules.count() + usize::from(is_core_route(route.name));
            assert_eq!(served, 1, "{:?}", route.name);
        }
    }

    #[test]
    fn names_and_arguments_are_used_once() {
        let names: HashSet<_> = MODULES.iter().map(|module| module.name).collect();
        assert_eq!(names.len(), MODULES.len());
        let processes = MODULES.iter().filter_map(|module| module.process.as_ref());
        let arguments: Vec<_> = processes.map(|process| process.argument).collect();
        let different: HashSet<_> = arguments.iter().collect();
        assert_eq!(different.len(), arguments.len());
    }
}
