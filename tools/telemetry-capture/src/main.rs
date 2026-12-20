mod keyboard;
mod server;
mod telemetry;
mod terminal;

use std::collections::VecDeque;
use std::error::Error;
use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine};
use prost::Message;
use sc_telemetry_client::stream;
use sc_telemetry_client::{connect, service_client, ConnectionStatus, Dial, Passphrase};
use sc_telemetry_mock::{sample_frames, MockServer};
use sc_telemetry_proto::v1::{Gauge, TelemetryStreamRequest, TelemetryStreamResponse};
use serde_json::{json, Value};
use server::UiHub;
use telemetry::{frame_events, merge_patch, meta_json, snapshot_json};
use tokio::net::TcpListener;
use tokio::time::MissedTickBehavior;

const MIN_PUBLISH_INTERVAL: Duration = Duration::from_millis(500);
const TERMINAL_STATE_INTERVAL: Duration = Duration::from_millis(50);
const FLUSH_TICK_INTERVAL: Duration = Duration::from_millis(20);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(5);
const RECENT_EVENT_LIMIT: usize = 30;
const FPS_WINDOW: Duration = Duration::from_secs(2);

struct Cli {
    mock: bool,
    ui: bool,
    port: u16,
    terminal: bool,
    terminal_port: u16,
    terminal_serial: Option<String>,
    terminal_baud: u32,
    record: Option<PathBuf>,
    decode_record: Option<PathBuf>,
}

fn parse_args() -> Result<Option<Cli>, Box<dyn Error>> {
    let mut mock = false;
    let mut ui = false;
    let mut port = 3942;
    let mut terminal = false;
    let mut terminal_port = 3950;
    let mut terminal_serial = None;
    let mut terminal_baud = 921600;
    let mut record = None;
    let mut decode_record = None;
    let mut args = std::env::args().skip(1);

    while let Some(argument) = args.next() {
        match argument.as_str() {
            "--mock" => mock = true,
            "--ui" => ui = true,
            "--terminal" => terminal = true,
            "--port" => {
                let value = args.next().ok_or("--port requires a port number")?;
                port = value
                    .parse()
                    .map_err(|_| format!("Invalid port: {value}"))?;
            }
            "--terminal-port" => {
                terminal = true;
                let value = args
                    .next()
                    .ok_or("--terminal-port requires a port number")?;
                terminal_port = value
                    .parse()
                    .map_err(|_| format!("Invalid terminal port: {value}"))?;
            }
            "--terminal-serial" => {
                terminal_serial = Some(
                    args.next()
                        .ok_or("--terminal-serial requires a port name")?,
                );
            }
            "--terminal-baud" => {
                let value = args.next().ok_or("--terminal-baud requires a rate")?;
                terminal_baud = value
                    .parse()
                    .map_err(|_| format!("Invalid terminal baud rate: {value}"))?;
            }
            "--record" => {
                record = Some(PathBuf::from(
                    args.next().ok_or("--record requires a file path")?,
                ));
            }
            "--decode-record" => {
                decode_record = Some(PathBuf::from(
                    args.next().ok_or("--decode-record requires a file path")?,
                ));
            }
            "--help" | "-h" => {
                println!(
                    "Usage:\n  \
                     sc-pad-telemetry-capture [--mock]\n  \
                     sc-pad-telemetry-capture [--mock] (--ui | --terminal) [--port PORT] [--terminal-port PORT] [--terminal-serial PORT] [--terminal-baud RATE] [--record FILE]\n\n\
                     sc-pad-telemetry-capture --decode-record FILE\n\n\
                     Without --ui, JSONL frames are written to stdout.\n\
                     With --ui, a read-only page listens on 127.0.0.1:PORT (default 3942).\n\
                     With --terminal, the SC Pad terminal protocol listens on 127.0.0.1:PORT (default 3950).\n\
                     With --terminal-serial, the terminal protocol is bridged over USB serial (default 921600 baud).\n\
                     With --decode-record, raw JSONL frames are decoded into prototype-ready snapshots on stdout.\n\
                     Live mode reads SC_TELEMETRY_PASSPHRASE."
                );
                return Ok(None);
            }
            _ => return Err(format!("Unknown argument: {argument}").into()),
        }
    }

    if record.is_some() && !ui {
        return Err("--record requires --ui; without --ui, redirect stdout instead".into());
    }
    if decode_record.is_some()
        && (mock || ui || terminal || terminal_serial.is_some() || record.is_some())
    {
        return Err("--decode-record cannot be combined with capture options".into());
    }
    if terminal_baud == 0 {
        return Err("--terminal-baud must be greater than zero".into());
    }

    Ok(Some(Cli {
        mock,
        ui,
        port,
        terminal,
        terminal_port,
        terminal_serial,
        terminal_baud,
        record,
        decode_record,
    }))
}

fn decode_record(path: &PathBuf) -> Result<(), Box<dyn Error>> {
    let input = File::open(path)?;
    let mut output = BufWriter::new(io::stdout().lock());

    for (index, line) in BufReader::new(input).lines().enumerate() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let record: Value = serde_json::from_str(&line)
            .map_err(|error| format!("{}:{}: {error}", path.display(), index + 1))?;
        if record.get("record_type").is_some() {
            continue;
        }
        let encoded = record
            .get("protobuf_base64")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("{}:{}: missing protobuf_base64", path.display(), index + 1))?;
        let raw = STANDARD.decode(encoded).map_err(|error| {
            format!(
                "{}:{}: invalid protobuf_base64: {error}",
                path.display(),
                index + 1
            )
        })?;
        let frame = TelemetryStreamResponse::decode(raw.as_slice()).map_err(|error| {
            format!(
                "{}:{}: invalid telemetry frame: {error}",
                path.display(),
                index + 1
            )
        })?;
        let mut snapshot = snapshot_json(&frame, None, &[]);
        if let Some(object) = snapshot.as_object_mut() {
            if let Some(received_at) = record.get("received_at_unix_ms") {
                object.insert("received_at_unix_ms".into(), received_at.clone());
            }
            if let Some(sequence) = record.get("sequence") {
                object.insert("sequence".into(), sequence.clone());
            }
        }
        serde_json::to_writer(&mut output, &snapshot)?;
        writeln!(output)?;
    }

    output.flush()?;
    Ok(())
}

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

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn status_json(status: &ConnectionStatus) -> Value {
    match status {
        ConnectionStatus::Connecting => json!({
            "code": "connecting",
            "error": null,
        }),
        ConnectionStatus::Connected => json!({
            "code": "connected",
            "error": null,
        }),
        ConnectionStatus::Disconnected { last_error } => json!({
            "code": "disconnected",
            "error": last_error,
        }),
        ConnectionStatus::Unauthenticated => json!({
            "code": "unauthenticated",
            "error": null,
        }),
        ConnectionStatus::Stale => json!({
            "code": "stale",
            "error": null,
        }),
    }
}

fn prune_frame_times(times: &mut VecDeque<Instant>, now: Instant) {
    while let Some(first) = times.front() {
        if now.duration_since(*first) > FPS_WINDOW {
            times.pop_front();
        } else {
            break;
        }
    }
}

fn measured_fps(times: &mut VecDeque<Instant>, now: Instant) -> Option<f64> {
    prune_frame_times(times, now);
    if times.len() < 2 {
        return None;
    }
    let first = *times.front()?;
    let last = *times.back()?;
    let elapsed = last.duration_since(first).as_secs_f64();
    if elapsed <= 0.05 {
        return None;
    }
    Some((times.len() - 1) as f64 / elapsed)
}

fn meta_with_runtime(
    base: &Value,
    frames_received: u64,
    ui_updates: u64,
    fps: Option<f64>,
    last_frame_at: Option<Instant>,
) -> Value {
    let mut map = base.as_object().cloned().unwrap_or_default();
    map.insert("frames_received".into(), json!(frames_received));
    map.insert("ui_updates".into(), json!(ui_updates));
    map.insert(
        "fps".into(),
        fps.map_or(Value::Null, |value| json!((value * 10.0).round() / 10.0)),
    );
    map.insert(
        "frame_age_ms".into(),
        last_frame_at
            .map(|instant| json!(instant.elapsed().as_millis() as u64))
            .unwrap_or(Value::Null),
    );
    Value::Object(map)
}

async fn flush_pending(
    hub: &UiHub,
    pending: &mut Option<Value>,
    terminal_pending: &mut Option<Value>,
    published: &mut Option<Value>,
    last_publish_at: &mut Option<Instant>,
    last_terminal_update_at: &mut Option<Instant>,
    meta: &Value,
    status: &Value,
    ui_updates: &mut u64,
) -> Result<(), Box<dyn Error>> {
    let now = Instant::now();
    let broadcast_due = pending.is_some()
        && last_publish_at.is_none_or(|at| now.duration_since(at) >= MIN_PUBLISH_INTERVAL);
    let terminal_due = terminal_pending.is_some()
        && last_terminal_update_at
            .is_none_or(|at| now.duration_since(at) >= TERMINAL_STATE_INTERVAL);
    if !broadcast_due && !terminal_due {
        return Ok(());
    }

    let mut broadcasted = false;
    if broadcast_due {
        let snapshot = pending.take().expect("checked above");
        let mut display_meta = meta.clone();
        match published.as_ref() {
            None => {
                let next_updates = ui_updates.wrapping_add(1);
                if let Some(map) = display_meta.as_object_mut() {
                    map.insert("ui_updates".into(), json!(next_updates));
                }
                hub.publish_snapshot(snapshot.clone(), display_meta, status.clone())
                    .await;
                *published = Some(snapshot.clone());
                *ui_updates = next_updates;
                broadcasted = true;
            }
            Some(previous) => {
                if let Some(patch) = merge_patch(previous, &snapshot) {
                    let next_updates = ui_updates.wrapping_add(1);
                    if let Some(map) = display_meta.as_object_mut() {
                        map.insert("ui_updates".into(), json!(next_updates));
                    }
                    hub.publish_patch(snapshot.clone(), patch, display_meta)
                        .await;
                    *published = Some(snapshot.clone());
                    *ui_updates = next_updates;
                    broadcasted = true;
                }
            }
        }
    }

    if broadcasted {
        *last_publish_at = Some(now);
        *last_terminal_update_at = Some(now);
        *terminal_pending = None;
    } else if terminal_due {
        let snapshot = terminal_pending.take().expect("checked above");
        let mut display_meta = meta.clone();
        if let Some(map) = display_meta.as_object_mut() {
            map.insert("ui_updates".into(), json!(*ui_updates));
        }
        hub.update_terminal_snapshot(snapshot, display_meta, status.clone())
            .await;
        *last_terminal_update_at = Some(now);
    }

    Ok(())
}

async fn run_capture(
    addr: &str,
    passphrase: &Passphrase,
    source: &str,
) -> Result<(), Box<dyn Error>> {
    let link = connect(addr, Some(passphrase)).await?;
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

async fn run_ui(
    cli: &Cli,
    addr: String,
    passphrase: Passphrase,
    source: &str,
) -> Result<(), Box<dyn Error>> {
    let hub = UiHub::new();
    if cli.ui {
        let listener = TcpListener::bind(("127.0.0.1", cli.port)).await?;
        let local_addr = listener.local_addr()?;
        let server_hub = hub.clone();
        tokio::spawn(async move {
            server::serve(listener, server_hub).await;
        });
        println!("Telemetry UI: http://{local_addr}");
    }
    if cli.terminal {
        let listener = TcpListener::bind(("127.0.0.1", cli.terminal_port)).await?;
        let local_addr = listener.local_addr()?;
        let terminal_hub = hub.clone();
        tokio::spawn(async move {
            terminal::serve(listener, terminal_hub).await;
        });
        println!("SC Pad terminal: tcp://{local_addr}");
    }
    if let Some(port_name) = &cli.terminal_serial {
        let serial_hub = hub.clone();
        let port_name = port_name.clone();
        let baud_rate = cli.terminal_baud;
        tokio::spawn(async move {
            terminal::serve_serial(serial_hub, port_name, baud_rate).await;
        });
    }

    let initial_status = status_json(&ConnectionStatus::Connecting);
    hub.update_status(initial_status.clone(), json!({})).await;
    eprintln!("Streaming {source} telemetry from {addr}. Press Ctrl+C to stop.");

    let mut record = match &cli.record {
        Some(path) => Some(BufWriter::new(File::create(path)?)),
        None => None,
    };

    let (senders, mut receivers) = stream::channels();
    let task = stream::spawn(
        Dial {
            addr,
            passphrase: Some(passphrase),
            after_rejection: false,
            fast_until: None,
        },
        senders,
    );
    {
        let hub = hub.clone();
        let mut actions = receivers.actions.clone();
        let mut link = receivers.channel.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    result = actions.changed() => {
                        if result.is_err() { break; }
                        let value = { actions.borrow_and_update().clone().map(|v| v.to_vec()).unwrap_or_default() };
                        hub.set_actions(value).await;
                    }
                    result = link.changed() => {
                        if result.is_err() { break; }
                        let value = { link.borrow_and_update().clone() };
                        hub.set_link(value).await;
                    }
                }
            }
        });
    }

    let mut current_status = initial_status;
    let mut current_meta = meta_json(None, source, None);
    let mut recent_events = Vec::new();
    let mut frame_times = VecDeque::new();
    let mut frames_received = 0_u64;
    let mut ui_updates = 0_u64;
    let mut last_frame_at = None;
    let mut published_snapshot = None;
    // Keep separate pending snapshots so fast terminal flushes never consume
    // the last patch still waiting for the slower browser broadcast.
    let mut pending_snapshot = None;
    let mut terminal_pending_snapshot = None;
    let mut last_publish_at = None;
    let mut last_terminal_update_at = None;

    let mut flush_tick = tokio::time::interval(FLUSH_TICK_INTERVAL);
    flush_tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
    flush_tick.tick().await;
    let mut heartbeat = tokio::time::interval(HEARTBEAT_INTERVAL);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Skip);
    heartbeat.tick().await;
    let interrupt = tokio::signal::ctrl_c();
    tokio::pin!(interrupt);

    loop {
        tokio::select! {
            biased;
            result = &mut interrupt => {
                result?;
                break;
            }
            result = receivers.frames.changed() => {
                if result.is_err() {
                    break;
                }
                let frame = receivers.frames.borrow_and_update().clone();
                let Some(frame) = frame else {
                    continue;
                };

                let received_at = unix_ms();
                let now = Instant::now();
                frames_received = frames_received.wrapping_add(1);
                last_frame_at = Some(now);
                frame_times.push_back(now);
                prune_frame_times(&mut frame_times, now);

                if let Some(record) = &mut record {
                    writeln!(record, "{}", frame_json(&frame, source)?)?;
                    record.flush()?;
                }

                recent_events.extend(frame_events(&frame, received_at));
                if recent_events.len() > RECENT_EVENT_LIMIT {
                    let overflow = recent_events.len() - RECENT_EVENT_LIMIT;
                    recent_events.drain(..overflow);
                }

                let contract = receivers.contract.borrow().clone();
                let snapshot = snapshot_json(
                    &frame,
                    contract.current(),
                    &recent_events,
                );
                pending_snapshot = Some(snapshot.clone());
                terminal_pending_snapshot = Some(snapshot);
                current_meta = meta_json(Some(&frame), source, Some(received_at));

                let runtime_meta = meta_with_runtime(
                    &current_meta,
                    frames_received,
                    ui_updates,
                    measured_fps(&mut frame_times, now),
                    last_frame_at,
                );
                flush_pending(
                    &hub,
                    &mut pending_snapshot,
                    &mut terminal_pending_snapshot,
                    &mut published_snapshot,
                    &mut last_publish_at,
                    &mut last_terminal_update_at,
                    &runtime_meta,
                    &current_status,
                    &mut ui_updates,
                ).await?;
            }
            result = receivers.status.changed() => {
                if result.is_err() {
                    break;
                }
                let status = receivers.status.borrow_and_update().clone();
                current_status = status_json(&status);
                let now = Instant::now();
                let runtime_meta = meta_with_runtime(
                    &current_meta,
                    frames_received,
                    ui_updates,
                    measured_fps(&mut frame_times, now),
                    last_frame_at,
                );
                hub.update_status(current_status.clone(), runtime_meta).await;
            }
            result = receivers.actions.changed() => {
                if result.is_err() {
                    break;
                }
                let actions = { receivers.actions.borrow_and_update().clone() };
                if let Some(record) = &mut record {
                    let entries = actions.as_ref().map(|items| items.iter().map(|action| json!({
                        "action_name": action.action_name,
                        "category": action.category,
                        "holdable": action.holdable,
                    })).collect::<Vec<_>>()).unwrap_or_default();
                    writeln!(record, "{}", json!({
                        "capture_version": 1,
                        "sdk_version": "sc-5.0.4",
                        "source": source,
                        "record_type": "triggerable_actions",
                        "received_at_unix_ms": unix_ms(),
                        "actions": entries,
                    }))?;
                    record.flush()?;
                }
            }
            _ = flush_tick.tick() => {
                let now = Instant::now();
                let runtime_meta = meta_with_runtime(
                    &current_meta,
                    frames_received,
                    ui_updates,
                    measured_fps(&mut frame_times, now),
                    last_frame_at,
                );
                flush_pending(
                    &hub,
                    &mut pending_snapshot,
                    &mut terminal_pending_snapshot,
                    &mut published_snapshot,
                    &mut last_publish_at,
                    &mut last_terminal_update_at,
                    &runtime_meta,
                    &current_status,
                    &mut ui_updates,
                ).await?;
            }
            _ = heartbeat.tick() => {
                let now = Instant::now();
                let runtime_meta = meta_with_runtime(
                    &current_meta,
                    frames_received,
                    ui_updates,
                    measured_fps(&mut frame_times, now),
                    last_frame_at,
                );
                hub.heartbeat(runtime_meta, current_status.clone()).await;
            }
        }
    }

    task.abort();
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let Some(cli) = parse_args()? else {
        return Ok(());
    };
    if let Some(path) = &cli.decode_record {
        return decode_record(path);
    }

    let _mock = if cli.mock {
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

    let (addr, passphrase, source) = match &_mock {
        Some(server) => (server.addr().to_string(), "mock".to_owned(), "mock"),
        None => (
            "127.0.0.1:2942".to_owned(),
            std::env::var("SC_TELEMETRY_PASSPHRASE")
                .map_err(|_| "Set SC_TELEMETRY_PASSPHRASE to the passphrase shown in the game.")?,
            "live",
        ),
    };
    let passphrase = Passphrase::parse(&passphrase)?.ok_or("The game passphrase is empty.")?;

    if cli.ui || cli.terminal || cli.terminal_serial.is_some() {
        run_ui(&cli, addr, passphrase, source).await
    } else {
        run_capture(&addr, &passphrase, source).await
    }
}
