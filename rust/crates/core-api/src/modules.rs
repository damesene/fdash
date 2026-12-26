//! What a feature with a crate of its own (`rust/modules/<name>/`, ADR-0056) gives the core, and what it gets.
//! The server puts the two together; no crate of the core names a module.

use std::fmt;
use std::path::Path;
use std::sync::Arc;

use fdash_application::plugins::{PluginAdmin, PluginHostOffer};
use fdash_application::ports::{
    AccessPolicy, Clock, Logger, PluginPackageManager, ProcessLauncher,
};
use fdash_contracts::RouteName;
use futures_util::future::{BoxFuture, FutureExt as _};

pub use crate::dispatch::{Input, Reply};
pub use crate::handlers::Handled;
pub use crate::mapping::{staged_to_dto, timestamp};

/// A feature with a crate of its own.
#[derive(Debug)]
pub struct CoreModule {
    /// Its folder in `rust/modules/`.
    pub name: &'static str,
    /// A process of its own, for work that the server must not do itself (principle 3).
    pub process: Option<ModuleProcess>,
    /// Wires it at the start of the core and answers its routes. It blocks: startup code. Fails with a text for the
    /// operator.
    pub connect: fn(ModuleParts<'_>) -> Result<Vec<ModuleRoute>, String>,
}

/// A mode of the core's executable that only the module starts.
#[derive(Debug)]
pub struct ModuleProcess {
    /// The one argument that chooses it.
    pub argument: &'static str,
    /// Runs until its work or its link ends. Returning ends the process and every thread of it.
    pub run: fn() -> Result<(), ProcessFailure>,
}

/// Two are the same when the same argument starts them.
impl PartialEq for ModuleProcess {
    fn eq(&self, other: &Self) -> bool {
        self.argument == other.argument
    }
}

impl Eq for ModuleProcess {}

/// Why such a process ends early, for its standard error output.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProcessFailure {
    /// It was not started by fdash.
    Usage(String),
    Broken(String),
}

/// What a module may use of the core.
#[derive(Clone)]
pub struct ModuleParts<'start> {
    /// The configuration folder, for state files.
    pub state_dir: &'start Path,
    /// This executable, for [`ModuleProcess`].
    pub executable: &'start str,
    /// A variable of the environment.
    pub variable: &'start dyn Fn(&str) -> Option<String>,
    pub launcher: Arc<dyn ProcessLauncher>,
    pub access: Arc<dyn AccessPolicy>,
    pub clock: Arc<dyn Clock>,
    pub logger: Arc<dyn Logger>,
    pub plugins: Arc<dyn PluginAdmin>,
    pub packages: Arc<dyn PluginPackageManager>,
    /// What this fdash offers plugins.
    pub offer: PluginHostOffer,
}

impl fmt::Debug for ModuleParts<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("ModuleParts")
            .finish_non_exhaustive()
    }
}

type Handle = dyn Fn(Input) -> BoxFuture<'static, Handled> + Send + Sync;

/// A JSON route of the contracts that a module serves. The core has checked the request, found the caller and keeps
/// the answers of changing requests (ADR-0017), as for its own routes.
pub struct ModuleRoute {
    pub(crate) name: RouteName,
    pub(crate) handle: Box<Handle>,
}

impl ModuleRoute {
    /// `handle` asks the access policy, as every use case does (principle 17).
    pub fn new<F>(name: RouteName, handle: impl Fn(Input) -> F + Send + Sync + 'static) -> Self
    where
        F: Future<Output = Handled> + Send + 'static,
    {
        let handle = Box::new(move |input| handle(input).boxed());
        Self { name, handle }
    }

    pub fn name(&self) -> RouteName {
        self.name
    }
}

impl fmt::Debug for ModuleRoute {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("ModuleRoute");
        fields.field("name", &self.name).finish_non_exhaustive()
    }
}
