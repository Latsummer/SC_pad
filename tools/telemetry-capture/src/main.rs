use std::error::Error;
use std::io::{self, Write};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine};
use prost::Message;
use sc_telemetry_client::{connect, service_client, Passphrase};
use sc_telemetry_mock::{sample_frames, MockServer};
use sc_telemetry_proto::v1::{Gauge, TelemetryStreamRequest, TelemetryStreamResponse};
use serde_json::{json, Value};

fn gauge_json(gauge: Option<&Gauge>) -> Option<Value> {
    gauge.map(|value| json!({ "current": value.current, "max": value.max }))
}

fn frame_json(frame: &TelemetryStreamResponse, source: &str) -> Result<Value, Box<dyn Error>> {
    let header = frame.header.as_ref();
    let vitals = frame.actor.as_ref().and_then(|actor| actor.vitals.as_ref());
    let flight = frame
        .vehicle
        .as_ref()
        .and_then(|vehicle| vehicle.state.as_ref())
        .and_then(|state| state.flight.as_ref());
    let flight_state = flight.and_then(|flight| flight.state.as_ref());
    Ok(json!({
        "capture_version": 1,
        "sdk_version": "sc-5.0.4",
        "source": source,
        "received_at_unix_ms": SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis(),
        "sequence": header.map(|header| header.sequence),
        "game_time_unix_ms": header.map(|header| header.game_time_unix_ms),
        "vitals": vitals.map(|vitals| json!({
            "heart_rate_bpm": vitals.heart_rate,
            "health": gauge_json(vitals.health.as_ref()),
            "oxygen": gauge_json(vitals.oxygen.as_ref()),
        })),
        "flight": flight_state.map(|state| json!({
            "landed": state.is_landed,
            "gear": state.gear,
            "vtol": state.vtol,
        })),
        "protobuf_base64": STANDARD.encode(frame.encode_to_vec()),
    }))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let mock_mode = match std::env::args().skip(1).collect::<Vec<_>>().as_slice() {
        [] => false,
        [option] if option == "--mock" => true,
        [option] if option == "--help" || option == "-h" => {
            println!("Usage: sc-pad-telemetry-capture [--mock]\nLive mode reads SC_TELEMETRY_PASSPHRASE.");
            return Ok(());
        }
        _ => return Err("Usage: sc-pad-telemetry-capture [--mock]".into()),
    };

    let mock = if mock_mode {
        Some(
            MockServer::builder()
                .frames(sample_frames(1000))
                .interval(Duration::from_millis(50))
                .passphrase("mock")
                .start()
                .await,
        )
    } else {
        None
    };
    let (addr, passphrase, source) = match &mock {
        Some(server) => (server.addr().to_string(), "mock".to_owned(), "mock"),
        None => (
            "127.0.0.1:2942".to_owned(),
            std::env::var("SC_TELEMETRY_PASSPHRASE")
                .map_err(|_| "Set SC_TELEMETRY_PASSPHRASE to the passphrase shown in the game.")?,
            "live",
        ),
    };
    let passphrase = Passphrase::parse(&passphrase)?.ok_or("The game passphrase is empty.")?;
    let link = connect(&addr, Some(&passphrase)).await?;
    let mut frames = service_client(&link)
        .telemetry_stream(TelemetryStreamRequest {})
        .await?
        .into_inner();

    eprintln!("Recording {source} telemetry from {addr}. Press Ctrl+C to stop.");
    let mut output = io::stdout().lock();
    let interrupt = tokio::signal::ctrl_c();
    tokio::pin!(interrupt);
    loop {
        tokio::select! {
            biased;
            result = &mut interrupt => {
                result?;
                return Ok(());
            }
            frame = frames.message() => {
                let frame = frame?.ok_or("The telemetry server ended the stream.")?;
                writeln!(output, "{}", frame_json(&frame, source)?)?;
                output.flush()?;
            }
        }
    }
}
