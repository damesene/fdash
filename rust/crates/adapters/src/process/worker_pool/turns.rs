//! Lets a limited number of tasks run at a time, and never two that use the same things.

use std::sync::{Arc, Mutex, PoisonError};

use tokio::sync::oneshot;

/// Lets at most `limit` tasks run at a time, and never two that use the same thing, so one that hangs
/// keeps a single turn busy, however many wait for it. The others begin in the order they came as they
/// can.
#[derive(Debug)]
pub(super) struct Turns {
    limit: usize,
    state: Arc<Mutex<State>>,
}

#[derive(Debug, Default)]
struct State {
    running: Vec<Running>,
    waiting: Vec<Waiting>,
    last_id: u64,
}

#[derive(Debug)]
struct Running {
    id: u64,
    uses: Vec<String>,
}

#[derive(Debug)]
struct Waiting {
    uses: Vec<String>,
    begin: oneshot::Sender<Turn>,
}

/// The right to run; it ends when it is dropped.
#[derive(Debug)]
pub(super) struct Turn {
    id: u64,
    turns: Turns,
}

impl Turns {
    pub(super) fn new(limit: usize) -> Self {
        Self {
            limit,
            state: Arc::default(),
        }
    }

    /// Gets in line at once; the answer comes when the task may begin.
    pub(super) fn ask(&self, uses: Vec<String>) -> oneshot::Receiver<Turn> {
        let (begin, turn) = oneshot::channel();
        self.with(|state| state.waiting.push(Waiting { uses, begin }));
        self.begin_next();
        turn
    }

    fn with<T>(&self, work: impl FnOnce(&mut State) -> T) -> T {
        work(&mut self.state.lock().unwrap_or_else(PoisonError::into_inner))
    }

    fn begin_next(&self) {
        // The lock is free while a turn is handed over: when nobody wants it any more, it ends here.
        while let Some((begin, id)) = self.with(|state| state.next(self.limit)) {
            let turns = Self {
                limit: self.limit,
                state: Arc::clone(&self.state),
            };
            drop(begin.send(Turn { id, turns }));
        }
    }
}

impl State {
    /// The first waiting task that may begin, now as a running one.
    fn next(&mut self, limit: usize) -> Option<(oneshot::Sender<Turn>, u64)> {
        if self.running.len() >= limit {
            return None;
        }
        let is_used = |one: &String| self.running.iter().any(|task| task.uses.contains(one));
        let index = self
            .waiting
            .iter()
            .position(|task| !task.uses.iter().any(is_used))?;
        let Waiting { uses, begin } = self.waiting.remove(index);
        self.last_id += 1;
        let id = self.last_id;
        self.running.push(Running { id, uses });
        Some((begin, id))
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        let id = self.id;
        self.turns
            .with(|state| state.running.retain(|task| task.id != id));
        self.turns.begin_next();
    }
}

#[cfg(test)]
mod tests {
    use tokio::sync::oneshot::Receiver;

    use super::{Turn, Turns};

    /// Tasks that wait or run, by name.
    struct Line {
        turns: Turns,
        asked: Vec<(&'static str, Receiver<Turn>)>,
        running: Vec<(&'static str, Turn)>,
    }

    impl Line {
        fn new() -> Self {
            Self {
                turns: Turns::new(2),
                asked: Vec::new(),
                running: Vec::new(),
            }
        }

        fn add(&mut self, name: &'static str, uses: &[&str]) {
            let uses = uses.iter().map(ToString::to_string).collect();
            self.asked.push((name, self.turns.ask(uses)));
        }

        /// The running tasks in the order they began.
        fn running(&mut self) -> Vec<&'static str> {
            for (name, turn) in &mut self.asked {
                self.running
                    .extend(turn.try_recv().map(|turn| (*name, turn)));
            }
            self.running.iter().map(|(name, _)| *name).collect()
        }

        fn end(&mut self, name: &str) {
            self.running.retain(|(running, _)| *running != name);
        }
    }

    #[test]
    fn two_tasks_run_at_a_time_and_the_others_in_the_order_they_came() {
        let mut line = Line::new();
        for name in ["a", "b", "c", "d"] {
            line.add(name, &[name]);
        }
        assert_eq!(line.running(), ["a", "b"]);
        line.end("a");
        assert_eq!(line.running(), ["b", "c"]);
        line.end("c");
        assert_eq!(line.running(), ["b", "d"]);
    }

    #[test]
    fn tasks_that_use_a_thing_that_hangs_get_one_turn_only() {
        let mut line = Line::new();
        line.add("dead 1", &["dead"]);
        line.add("dead 2", &["dead", "a"]);
        line.add("a", &["a"]);
        line.add("b", &["b"]);
        assert_eq!(line.running(), ["dead 1", "a"]);
        line.end("a");
        assert_eq!(line.running(), ["dead 1", "b"]);
        line.end("b");
        assert_eq!(line.running(), ["dead 1"]);
        line.end("dead 1");
        assert_eq!(line.running(), ["dead 2"]);
    }

    #[test]
    fn a_task_nobody_waits_for_any_more_takes_no_turn() {
        let mut line = Line::new();
        line.add("a", &["disk"]);
        line.add("gone", &["disk"]);
        line.add("b", &["disk"]);
        assert_eq!(line.running(), ["a"]);
        line.asked.retain(|(name, _)| *name != "gone");
        line.end("a");
        assert_eq!(line.running(), ["b"]);
    }
}
