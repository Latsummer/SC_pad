use std::collections::VecDeque;
use std::error::Error;
use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::path::PathBuf;
use std::time::Instant;

use base64::{engine::general_purpose::STANDARD, Engine};
use prost::Message;
use sc_telemetry_client::{connect, service_client, ConnectionStatus, Dial, Passphrase};
use sc_telemetry_proto::v1::{TelemetryStreamRequest, TelemetryStreamResponse};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio::time::MissedTickBehavior;

use super::publish::{flush_pending, FLUSH_TICK_INTERVAL, HEARTBEAT_INTERVAL, RECENT_EVENT_LIMIT};
use super::status::{measured_fps, meta_with_runtime, prune_frame_times, status_json, unix_ms};
use crate::capture::frame_json;
use crate::cli::Cli;
use crate::hub::UiHub;
use crate::telemetry::{frame_events, meta_json, snapshot_json};

#[allow(dead_code)]
pub(super) fn decode_record(path: &PathBuf) -> Result<(), Box<dyn Error>> {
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

#[allow(dead_code)]
pub(super) async fn run_capture(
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

#[allow(dead_code)]
pub(super) async fn run_ui_legacy(
    cli: &Cli,
    addr: String,
    passphrase: Passphrase,
    source: &str,
) -> Result<(), Box<dyn Error>> {
    let hub = UiHub::new();
    if cli.ui {
        let listener = TcpListener::bind(("127.0.0.1", cli.display_port)).await?;
        let local_addr = listener.local_addr()?;
        let server_hub = hub.clone();
        tokio::spawn(async move {
            crate::server::serve_display(listener, server_hub).await;
        });
        println!("Telemetry UI: http://{local_addr}");
    }
    if cli.terminal {
        let listener = TcpListener::bind(("127.0.0.1", cli.terminal_port)).await?;
        let local_addr = listener.local_addr()?;
        let terminal_hub = hub.clone();
        tokio::spawn(async move {
            crate::terminal::serve(listener, terminal_hub).await;
        });
        println!("SC Pad terminal: tcp://{local_addr}");
    }
    if let Some(port_name) = &cli.terminal_serial {
        let serial_hub = hub.clone();
        let port_name = port_name.clone();
        let baud_rate = cli.terminal_baud;
        let (_unused_shutdown, shutdown) = watch::channel(false);
        tokio::spawn(async move {
            crate::terminal::serve_serial(serial_hub, port_name, baud_rate, shutdown).await;
        });
    }

    let initial_status = status_json(&ConnectionStatus::Connecting);
    hub.update_status(initial_status.clone(), json!({})).await;
    eprintln!("Streaming {source} telemetry from {addr}. Press Ctrl+C to stop.");

    let mut record = match &cli.record {
        Some(path) => Some(BufWriter::new(File::create(path)?)),
        None => None,
    };

    let (senders, mut receivers) = sc_telemetry_client::stream::channels();
    let task = sc_telemetry_client::stream::spawn(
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
                let snapshot = snapshot_json(&frame, contract.current(), &recent_events);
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
