use std::{error::Error, path::PathBuf};

#[allow(dead_code)]
pub struct Cli {
    pub mock: bool,
    pub ui: bool,
    pub control_port: u16,
    pub control_port_explicit: bool,
    pub display_port: u16,
    pub terminal: bool,
    pub terminal_port: u16,
    pub terminal_serial: Option<String>,
    pub terminal_baud: u32,
    pub record: Option<PathBuf>,
    pub record_dir: PathBuf,
    pub record_segment_mb: u64,
    pub decode_record: Option<PathBuf>,
}

pub fn parse_args() -> Result<Option<Cli>, Box<dyn Error>> {
    let mut control_port = 21818;
    let mut control_port_explicit = false;
    let mut args = std::env::args().skip(1);

    while let Some(argument) = args.next() {
        match argument.as_str() {
            "--control-port" => {
                let value = args.next().ok_or("--control-port requires a port number")?;
                control_port = value
                    .parse()
                    .map_err(|_| format!("Invalid control port: {value}"))?;
                control_port_explicit = true;
            }
            "--help" | "-h" => {
                println!(
                    "Usage:\n  sc-hub [--control-port PORT]\n\n\
                     Starts the local SC Hub control plane (default http://127.0.0.1:21818).\n\
                     If the default port is occupied, the next free port is selected.\n\
                     Telemetry, display, recording and SC Pad connections are configured on the control page."
                );
                return Ok(None);
            }
            _ => return Err(format!("Unknown argument: {argument}").into()),
        }
    }

    if control_port == 0 {
        return Err("Control port must be greater than zero".into());
    }

    Ok(Some(Cli {
        mock: false,
        ui: true,
        control_port,
        control_port_explicit,
        display_port: 21919,
        terminal: false,
        terminal_port: 3950,
        terminal_serial: None,
        terminal_baud: 921_600,
        record: None,
        record_dir: PathBuf::from("recordings"),
        record_segment_mb: crate::capture::DEFAULT_SEGMENT_MB,
        decode_record: None,
    }))
}
