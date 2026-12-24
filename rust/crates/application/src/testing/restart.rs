//! No counterpart: the Node tests give the use cases an object of functions.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::DomainError;

use super::recording::lock;
use crate::ports::Clock;
use crate::{RestartControl, RestartMode, RestartState, RestartView};

/// Follows the rules of [`RestartState`] with a number of running jobs the test sets; nothing restarts.
#[derive(Debug)]
pub struct FakeRestartControl {
    clock: Arc<dyn Clock>,
    state: Mutex<RestartState>,
    pub running_jobs: Mutex<usize>,
}

impl FakeRestartControl {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            clock,
            state: Mutex::default(),
            running_jobs: Mutex::default(),
        }
    }
}

#[async_trait]
impl RestartControl for FakeRestartControl {
    fn view(&self) -> RestartView {
        RestartView {
            state: *lock(&self.state),
            pending_changes: false,
            running_jobs: *lock(&self.running_jobs),
            start_id: "start".to_owned(),
        }
    }

    async fn request(&self, mode: RestartMode) -> Result<RestartView, DomainError> {
        {
            let running = *lock(&self.running_jobs);
            let mut state = lock(&self.state);
            *state = state.request(mode, self.clock.now(), running)?;
        }
        Ok(self.view())
    }

    async fn cancel(&self) -> Result<RestartView, DomainError> {
        {
            let mut state = lock(&self.state);
            *state = state.cancel()?;
        }
        Ok(self.view())
    }
}
