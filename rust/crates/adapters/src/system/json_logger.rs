//! Counterpart of `packages/adapters-node/src/system/pino-logger.ts`: the lines pino writes.

use std::fmt;
use std::io::Write;
use std::sync::{Arc, Mutex, PoisonError};

use fdash_application::ports::{Clock, LogLevel, Logger};
use fdash_domain::text_enum;
use fdash_json::{Json, JsonObject, from_integer};

text_enum! {
    /// The least level that is written (`server.logLevel`).
    LogThreshold {
        Trace = "trace",
        Debug = "debug",
        Info = "info",
        Warn = "warn",
        Error = "error",
        Fatal = "fatal",
    }
}

pub struct JsonLoggerOptions {
    pub level: LogThreshold,
    /// `name` of every line, for example `fdash`.
    pub name: String,
    pub process_id: u32,
    /// Left out of the lines when it is not known.
    pub host_name: Option<String>,
    pub clock: Arc<dyn Clock>,
    /// Where the lines go: the standard output, which a container's log is.
    pub output: Box<dyn Write + Send>,
}

/// Structured JSON logging, one line per entry: `level` (pino's number), `time`, `pid`, `hostname`,
/// `name`, the fields and `msg`.
pub struct JsonLogger {
    shared: Arc<Shared>,
    bound: JsonObject,
}

struct Shared {
    level: LogThreshold,
    clock: Arc<dyn Clock>,
    output: Mutex<Box<dyn Write + Send>>,
}

impl JsonLogger {
    pub fn new(options: JsonLoggerOptions) -> Self {
        let host_name = options.host_name.map(|name| ("hostname", name.into()));
        let bound = [("pid", options.process_id.into())]
            .into_iter()
            .chain(host_name)
            .chain([("name", options.name.into())])
            .collect();
        Self {
            shared: Arc::new(Shared {
                level: options.level,
                clock: options.clock,
                output: Mutex::new(options.output),
            }),
            bound,
        }
    }
}

impl Logger for JsonLogger {
    fn log(&self, level: LogLevel, message: &str, fields: JsonObject) {
        let number = level_number(level);
        if number < threshold_number(self.shared.level) {
            return;
        }
        let time = Json::Number(from_integer(self.shared.clock.now()));
        let line: JsonObject = [("level".into(), number.into()), ("time".into(), time)]
            .into_iter()
            .chain(self.bound.clone())
            .chain(fields)
            .chain([("msg".into(), message.into())])
            .collect();
        let mut line = Json::Object(line).to_text();
        line.push('\n');
        let output = &self.shared.output;
        let mut output = output.lock().unwrap_or_else(PoisonError::into_inner);
        // A log that cannot be written has nowhere to say so.
        drop(
            output
                .write_all(line.as_bytes())
                .and_then(|()| output.flush()),
        );
    }

    fn child(&self, fields: JsonObject) -> Arc<dyn Logger> {
        Arc::new(Self {
            shared: Arc::clone(&self.shared),
            bound: self.bound.clone().into_iter().chain(fields).collect(),
        })
    }
}

impl fmt::Debug for JsonLogger {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "JsonLogger({})", self.shared.level)
    }
}

impl fmt::Debug for JsonLoggerOptions {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "JsonLoggerOptions({}, {})",
            self.name, self.level
        )
    }
}

const fn level_number(level: LogLevel) -> u32 {
    match level {
        LogLevel::Debug => 20,
        LogLevel::Info => 30,
        LogLevel::Warn => 40,
        LogLevel::Error => 50,
    }
}

const fn threshold_number(level: LogThreshold) -> u32 {
    match level {
        LogThreshold::Trace => 10,
        LogThreshold::Debug => 20,
        LogThreshold::Info => 30,
        LogThreshold::Warn => 40,
        LogThreshold::Error => 50,
        LogThreshold::Fatal => 60,
    }
}
