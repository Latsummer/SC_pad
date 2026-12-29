#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

mod capture;
mod cli;
mod config;
mod hub;
mod keyboard;
mod launcher;
mod replay;
mod server;
mod service;
mod telemetry;
mod terminal;

use std::error::Error;
use std::sync::Arc;

fn main() -> Result<(), Box<dyn Error>> {
    let Some(cli) = cli::parse_args()? else {
        return Ok(());
    };
    if std::env::var_os("SC_HUB_NO_UI").is_some() {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()?;
        return runtime.block_on(service::run_service(cli, None, None));
    }
    let Some(instance) = launcher::Instance::acquire()? else {
        return Ok(());
    };
    let state = launcher::ServiceState::new();
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel();
    let service_state = Arc::clone(&state);
    let service_thread = std::thread::spawn(move || {
        let outcome = (|| -> Result<(), String> {
            let runtime = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .map_err(|error| error.to_string())?;
            runtime
                .block_on(service::run_service(
                    cli,
                    Some(Arc::clone(&service_state)),
                    Some(stop_rx),
                ))
                .map_err(|error| error.to_string())
        })();
        match outcome {
            Ok(()) => service_state.finish(None),
            Err(error) => {
                eprintln!("SC Hub stopped with an error: {error}");
                service_state.finish(Some(error));
            }
        }
    });
    let ui_result = launcher::run(Arc::clone(&state), stop_tx, instance);
    let _ = service_thread.join();
    ui_result.map_err(|error| Box::new(error) as Box<dyn Error>)
}
