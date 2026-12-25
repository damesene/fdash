//! `fdash-make-component <module.wasm> <component.wasm>`: what `wasm-tools component new` does, with its checks.

use std::process::ExitCode;
use std::{env, error::Error, fs};

use wit_component::ComponentEncoder;

fn run() -> Result<(), Box<dyn Error>> {
    let mut paths = env::args_os().skip(1);
    let (Some(module), Some(component)) = (paths.next(), paths.next()) else {
        return Err("Usage: fdash-make-component <module.wasm> <component.wasm>".into());
    };
    let mut encoder = ComponentEncoder::default();
    encoder.validate(true).module(&fs::read(module)?)?;
    fs::write(component, encoder.encode()?)?;
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error:?}");
            ExitCode::FAILURE
        }
    }
}
