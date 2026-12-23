mod capture;
mod config;
mod keyboard;
mod replay;
mod server;
mod telemetry;
mod terminal;

use std::collections::VecDeque;
use std::error::Error;
use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine};
use capture::RecordingWriter;
use prost::Message;
use sc_telemetry_client::stream;
use sc_telemetry_client::{
    connect, service_client, ConnectionStatus, ContractLatch, Dial, Link, Passphrase,
    TrackedContract,
};
use sc_telemetry_mock::{sample_frames, MockServer};
use sc_telemetry_proto::v1::{
    Gauge, TelemetryStreamRequest, TelemetryStreamResponse, TriggerableAction,
};
use serde_json::{json, Value};
use server::{ControlCommand, UiHub};
use telemetry::{frame_events, merge_patch, meta_json, snapshot_json};
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use tokio::time::MissedTickBehavior;

const MIN_PUBLISH_INTERVAL: Duration = Duration::from_millis(40);
const TERMINAL_STATE_INTERVAL: Duration = Duration::from_millis(50);
const FLUSH_TICK_INTERVAL: Duration = Duration::from_millis(20);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(5);
const RECENT_EVENT_LIMIT: usize = 30;
const FPS_WINDOW: Duration = Duration::from_secs(2);
const REPLAY_TICK_INTERVAL: Duration = Duration::from_millis(5);
const REPLAY_MAX_STEPS_PER_TICK: usize = 128;

struct Cli {
    mock: bool,
    ui: bool,
    control_port: u16,
    display_port: u16,
    terminal: bool,
    terminal_port: u16,
    terminal_serial: Option<String>,
    terminal_baud: u32,
    record: Option<PathBuf>,
    record_dir: PathBuf,
    record_segment_mb: u64,
    decode_record: Option<PathBuf>,
}

fn parse_args() -> Result<Option<Cli>, Box<dyn Error>> {
    let mut mock = false;
    let mut ui = true;
    let mut ui_explicit = false;
    let mut control_port = 21818;
    let mut display_port = 21919;
    let mut terminal = false;
    let mut terminal_port = 3950;
    let mut terminal_serial = None;
    let mut terminal_baud = 921600;
    let mut record = None;
    let mut record_dir = PathBuf::from("recordings");
    let mut record_segment_mb = capture::DEFAULT_SEGMENT_MB;
    let mut decode_record = None;
    let mut args = std::env::args().skip(1);

    while let Some(argument) = args.next() {
        match argument.as_str() {
            "--mock" => mock = true,
            "--ui" => {
                ui = true;
                ui_explicit = true;
            }
            "--no-ui" => {
                ui = false;
                ui_explicit = true;
            }
            "--terminal" => terminal = true,
            "--control-port" => {
                let value = args.next().ok_or("--control-port requires a port number")?;
                control_port = value
                    .parse()
                    .map_err(|_| format!("Invalid control port: {value}"))?;
            }
            "--display-port" | "--port" => {
                let value = args.next().ok_or("--display-port requires a port number")?;
                display_port = value
                    .parse()
                    .map_err(|_| format!("Invalid display port: {value}"))?;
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
            "--record-dir" => {
                record_dir = PathBuf::from(
                    args.next()
                        .ok_or("--record-dir requires a directory path")?,
                );
            }
            "--record-segment-mb" => {
                let value = args.next().ok_or("--record-segment-mb requires a number")?;
                record_segment_mb = value
                    .parse()
                    .map_err(|_| format!("Invalid segment size: {value}"))?;
                capture::validate_segment_mb(record_segment_mb)?;
            }
            "--decode-record" => {
                decode_record = Some(PathBuf::from(
                    args.next().ok_or("--decode-record requires a file path")?,
                ));
            }
            "--help" | "-h" => {
                println!(
                    "Usage:\n  \
                     sc-hub [--mock] [--ui | --no-ui]\n  \
                     sc-hub [--mock] [--terminal] [--control-port PORT] [--display-port PORT] [--terminal-port PORT] [--terminal-serial PORT] [--terminal-baud RATE] [--record FILE] [--record-dir DIR] [--record-segment-mb 50..80]\n\n\
                     sc-hub --decode-record FILE\n\n\
                     UI mode starts by default. Use --no-ui to write raw JSONL frames to stdout.\n\
                     In UI mode, the local control plane listens on 127.0.0.1:21818 and the display page listens on 0.0.0.0:21919 by default.\n\
                     With --terminal, the SC Pad terminal protocol listens on 127.0.0.1:PORT (default 3950).\n\
                     With --terminal-serial, the terminal protocol is bridged over USB serial (default 921600 baud).\n\
                     With --decode-record, raw JSONL frames are decoded into prototype-ready snapshots on stdout.\n\
                     Live mode reads SC_TELEMETRY_PASSPHRASE, or accepts the passphrase on the UI page."
                );
                return Ok(None);
            }
            _ => return Err(format!("Unknown argument: {argument}").into()),
        }
    }

    if decode_record.is_some() && !ui_explicit {
        ui = false;
    }
    if record.is_some() && !ui {
        return Err("--record requires UI mode; without --ui, redirect stdout instead".into());
    }
    if decode_record.is_some()
        && (mock || ui || terminal || terminal_serial.is_some() || record.is_some())
    {
        return Err("--decode-record cannot be combined with capture options".into());
    }
    if terminal_baud == 0 {
        return Err("--terminal-baud must be greater than zero".into());
    }
    if control_port == 0 || display_port == 0 {
        return Err("Ports must be greater than zero".into());
    }
    if control_port == display_port {
        return Err("--control-port and --display-port must be different".into());
    }

    Ok(Some(Cli {
        mock,
        ui,
        control_port,
        display_port,
        terminal,
        terminal_port,
        terminal_serial,
        terminal_baud,
        record,
        record_dir,
        record_segment_mb,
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

#[derive(Clone)]
struct MockEndpoint {
    addr: String,
    passphrase: Passphrase,
}

enum SourceEvent {
    Frame {
        generation: u64,
        received_at_unix_ms: u64,
        frame: Arc<TelemetryStreamResponse>,
        contract: Option<TrackedContract>,
    },
    Status {
        generation: u64,
        status: ConnectionStatus,
    },
    Actions {
        generation: u64,
        actions: Vec<TriggerableAction>,
    },
    Link {
        generation: u64,
        link: Option<Link>,
    },
}

struct ActiveStream {
    save_on_first_frame: Option<String>,
    generation: u64,
    game: stream::GameTask,
    producer: tokio::task::JoinHandle<()>,
}

impl ActiveStream {
    fn abort(self) {
        self.game.abort();
        self.producer.abort();
    }
}

fn spawn_stream_source(
    addr: String,
    passphrase: Passphrase,
    generation: u64,
    events: mpsc::UnboundedSender<SourceEvent>,
) -> ActiveStream {
    let (senders, mut receivers) = stream::channels();
    let game = stream::spawn(
        Dial {
            addr,
            passphrase: Some(passphrase),
            after_rejection: false,
            fast_until: None,
        },
        senders,
    );
    let mut status_receiver = receivers.status.clone();
    let mut actions_receiver = receivers.actions.clone();
    let mut link_receiver = receivers.channel.clone();
    let producer = tokio::spawn(async move {
        let _ = events.send(SourceEvent::Status {
            generation,
            status: status_receiver.borrow().clone(),
        });
        let _ = events.send(SourceEvent::Actions {
            generation,
            actions: actions_receiver
                .borrow()
                .as_ref()
                .map(|items| items.iter().cloned().collect())
                .unwrap_or_default(),
        });
        let _ = events.send(SourceEvent::Link {
            generation,
            link: link_receiver.borrow().clone(),
        });
        let mut contract = ContractLatch::default();
        loop {
            tokio::select! {
                result = status_receiver.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let status = status_receiver.borrow_and_update().clone();
                    if events.send(SourceEvent::Status { generation, status }).is_err() {
                        break;
                    }
                }
                result = actions_receiver.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let actions = actions_receiver
                        .borrow_and_update()
                        .as_ref()
                        .map(|items| items.iter().cloned().collect())
                        .unwrap_or_default();
                    if events.send(SourceEvent::Actions { generation, actions }).is_err() {
                        break;
                    }
                }
                result = link_receiver.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let link = link_receiver.borrow_and_update().clone();
                    if events.send(SourceEvent::Link { generation, link }).is_err() {
                        break;
                    }
                }
                result = receivers.frames.changed() => {
                    if result.is_err() {
                        break;
                    }
                    let frame = receivers.frames.borrow_and_update().clone();
                    let Some(frame) = frame else {
                        continue;
                    };
                    contract.absorb(&frame);
                    let event = SourceEvent::Frame {
                        generation,
                        received_at_unix_ms: unix_ms(),
                        frame: Arc::new(frame),
                        contract: contract.current().cloned(),
                    };
                    if events.send(event).is_err() {
                        break;
                    }
                }
            }
        }
    });
    ActiveStream {
        save_on_first_frame: None,
        generation,
        game,
        producer,
    }
}

struct ReplayRuntime {
    recording: replay::ReplayRecording,
    position: usize,
    playing: bool,
    speed: f64,
    ended: bool,
    recent_events: Vec<Value>,
    next_due: Option<Instant>,
}

impl ReplayRuntime {
    fn new(recording: replay::ReplayRecording, speed: f64) -> Self {
        Self {
            recording,
            position: 0,
            playing: false,
            speed,
            ended: false,
            recent_events: Vec::new(),
            next_due: None,
        }
    }

    fn summary(&self) -> Value {
        self.recording
            .summary(self.position, self.playing, self.speed, self.ended)
    }

    fn delay_after_current(&self) -> Duration {
        let Some(next) = self.recording.frames.get(self.position + 1) else {
            return Duration::from_millis(1);
        };
        let current = &self.recording.frames[self.position];
        let recorded_ms = next
            .received_at_unix_ms
            .saturating_sub(current.received_at_unix_ms)
            .clamp(1, 5_000);
        Duration::from_secs_f64(recorded_ms as f64 / 1000.0 / self.speed)
            .max(Duration::from_millis(1))
    }

    fn snapshot_at_position(&mut self) -> (Value, Value) {
        let index = self
            .position
            .min(self.recording.frames.len().saturating_sub(1));
        let (frame, received_at, contract) = {
            let entry = &self.recording.frames[index];
            (
                Arc::clone(&entry.frame),
                entry.received_at_unix_ms,
                entry.contract.clone(),
            )
        };
        self.recent_events
            .extend(frame_events(frame.as_ref(), received_at));
        if self.recent_events.len() > RECENT_EVENT_LIMIT {
            let overflow = self.recent_events.len() - RECENT_EVENT_LIMIT;
            self.recent_events.drain(..overflow);
        }
        let snapshot = snapshot_json(frame.as_ref(), contract.as_ref(), &self.recent_events);
        let mut meta = meta_json(Some(frame.as_ref()), "replay", Some(received_at));
        if let Some(map) = meta.as_object_mut() {
            map.insert("replay_position".into(), json!(index));
            map.insert(
                "replay_frame_count".into(),
                json!(self.recording.frames.len()),
            );
        }
        (snapshot, meta)
    }
}

fn runtime_json(
    mode: &str,
    label: &str,
    connected: bool,
    status: &Value,
    recording: &Value,
    replay: &Value,
    default_record_dir: &str,
    default_segment_mb: u64,
    default_display_port: u16,
    default_display_host: Option<&str>,
    mock_available: bool,
    error: Option<&str>,
) -> Value {
    json!({
        "source": {
            "mode": mode,
            "label": label,
            "connected": connected,
            "status": status,
        },
        "recording": recording,
        "replay": replay,
        "defaults": {
            "record_directory": default_record_dir,
            "segment_mb": default_segment_mb,
            "display_port": default_display_port,
            "display_host": default_display_host,
            "mock_available": mock_available,
        },
        "error": error,
    })
}

fn idle_status_json() -> Value {
    json!({ "code": "idle", "error": null })
}

fn local_display_host() -> Option<String> {
    if let Some(host) = std::env::var_os("SC_HUB_DISPLAY_HOST").filter(|value| !value.is_empty()) {
        return Some(host.to_string_lossy().into_owned());
    }
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        let mut candidates = Vec::new();
        for interface in interfaces {
            let if_addrs::IfAddr::V4(address) = interface.addr else {
                continue;
            };
            let ip = address.ip;
            if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
                continue;
            }
            let name = interface.name.to_ascii_lowercase();
            const VIRTUAL: &[&str] = &[
                "utun",
                "tun",
                "tap",
                "awdl",
                "llw",
                "bridge",
                "docker",
                "veth",
                "vmnet",
                "vbox",
                "tailscale",
                "zerotier",
                "wireguard",
                "wg",
                "ppp",
                "loopback",
                "anpi",
                "ap",
            ];
            if VIRTUAL.iter().any(|prefix| name.starts_with(prefix)) {
                continue;
            }
            let mut score = if name.starts_with("en") {
                let suffix: String = name
                    .chars()
                    .skip(2)
                    .take_while(char::is_ascii_digit)
                    .collect();
                1000 - suffix.parse::<i32>().unwrap_or(99)
            } else if name.contains("wi-fi") || name.contains("wlan") || name.contains("wireless") {
                900
            } else if name.contains("ethernet")
                || name.contains("以太网")
                || name.starts_with("eth")
            {
                800
            } else {
                500
            };
            if ip.is_private() {
                score += 50;
            }
            candidates.push((score, ip.to_string()));
        }
        candidates.sort_by(|left, right| right.0.cmp(&left.0).then(left.1.cmp(&right.1)));
        if let Some((_, host)) = candidates.into_iter().next() {
            return Some(host);
        }
    }
    // Fallback: choose the primary outbound address without sending packets.
    for target in ["8.8.8.8:80", "1.1.1.1:80", "192.168.1.1:80"] {
        let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0") else {
            continue;
        };
        if socket.connect(target).is_err() {
            continue;
        }
        let Ok(address) = socket.local_addr() else {
            continue;
        };
        match address.ip() {
            std::net::IpAddr::V4(ip)
                if !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified() =>
            {
                return Some(ip.to_string());
            }
            std::net::IpAddr::V6(ip) if !ip.is_loopback() && !ip.is_unspecified() => {
                return Some(ip.to_string());
            }
            _ => {}
        }
    }
    None
}

fn replay_status_json() -> Value {
    json!({ "code": "replay", "error": null })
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

#[allow(dead_code)]
async fn run_ui_legacy(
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
            server::serve_display(listener, server_hub).await;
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

fn stop_recording(recorder: &mut Option<RecordingWriter>, status: &mut Value) {
    if let Some(writer) = recorder.take() {
        let mut stopped = writer.status();
        if let Some(map) = stopped.as_object_mut() {
            map.insert("active".into(), json!(false));
            map.insert("stopped".into(), json!(true));
        }
        *status = stopped;
    }
}

async fn run_ui(
    cli: &Cli,
    mock_endpoint: Option<MockEndpoint>,
    env_passphrase: Option<Passphrase>,
) -> Result<(), Box<dyn Error>> {
    let hub = UiHub::new();
    let display_host = local_display_host();
    let mut controls = hub
        .take_control_receiver()
        .ok_or("telemetry control receiver was already taken")?;
    if cli.ui {
        let control_listener = TcpListener::bind(("127.0.0.1", cli.control_port)).await?;
        let display_listener = TcpListener::bind(("0.0.0.0", cli.display_port)).await?;
        let control_addr = control_listener.local_addr()?;
        let display_addr = display_listener.local_addr()?;
        let control_hub = hub.clone();
        tokio::spawn(async move {
            server::serve_control(control_listener, control_hub).await;
        });
        let display_hub = hub.clone();
        tokio::spawn(async move {
            server::serve_display(display_listener, display_hub).await;
        });
        let display_port = display_addr.port();
        println!("Control plane (localhost only): http://{control_addr}");
        println!("Display page (localhost): http://127.0.0.1:{display_port}");
        if let Some(host) = &display_host {
            println!("Display page (LAN): http://{host}:{display_port}");
        }
        println!("SC Pad observer: http://{control_addr}/observer/");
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

    let default_record_directory = if let Some(path) = &cli.record {
        path.parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or(&cli.record_dir)
            .to_string_lossy()
            .into_owned()
    } else {
        cli.record_dir.to_string_lossy().into_owned()
    };
    let default_segment_mb = cli.record_segment_mb;
    let default_display_port = cli.display_port;
    let mock_available = mock_endpoint.is_some();
    let (source_tx, mut source_rx) = mpsc::unbounded_channel::<SourceEvent>();
    let mut active: Option<ActiveStream> = None;
    let mut replay: Option<ReplayRuntime> = None;
    let mut recorder: Option<RecordingWriter> = None;
    let mut recording_status = json!({ "active": false });
    let mut mode = "idle".to_owned();
    let mut source_label = "未连接".to_owned();
    let mut current_status = idle_status_json();
    let mut current_meta = meta_json(None, "idle", None);
    let mut last_error: Option<String> = None;
    let mut generation = 0_u64;
    let mut config_error = None;
    let mut saved = if cli.ui {
        match config::path().and_then(|path| config::load(&path)) {
            Ok(value) => value,
            Err(error) => {
                config_error = Some(format!("配置读取失败：{error}"));
                None
            }
        }
    } else {
        None
    };

    if let Some(path) = &cli.record {
        let writer = RecordingWriter::create(path, default_segment_mb)?;
        recording_status = writer.status();
        recorder = Some(writer);
        eprintln!("Recording telemetry to {}.", path.display());
    }

    if let Some(mock) = mock_endpoint.clone() {
        generation = generation.wrapping_add(1);
        active = Some(spawn_stream_source(
            mock.addr,
            mock.passphrase,
            generation,
            source_tx.clone(),
        ));
        mode = "mock".to_owned();
        source_label = "模拟遥测".to_owned();
        current_status = status_json(&ConnectionStatus::Connecting);
        current_meta = meta_json(None, "mock", None);
    } else if let Some(passphrase) = env_passphrase.or_else(|| saved.clone()) {
        generation = generation.wrapping_add(1);
        active = Some(spawn_stream_source(
            "127.0.0.1:2942".to_owned(),
            passphrase,
            generation,
            source_tx.clone(),
        ));
        mode = "live".to_owned();
        source_label = "实时遥测".to_owned();
        current_status = status_json(&ConnectionStatus::Connecting);
        current_meta = meta_json(None, "live", None);
    }
    hub.update_status(current_status.clone(), current_meta.clone())
        .await;
    eprintln!("Telemetry control UI is ready. Press Ctrl+C to stop.");

    let mut recent_events: Vec<Value> = Vec::new();
    let mut frame_times = VecDeque::new();
    let mut frames_received = 0_u64;
    let mut ui_updates = 0_u64;
    let mut last_frame_at: Option<Instant> = None;
    let mut published_snapshot: Option<Value> = None;
    let mut pending_snapshot: Option<Value> = None;
    let mut terminal_pending_snapshot: Option<Value> = None;
    let mut last_publish_at: Option<Instant> = None;
    let mut last_terminal_update_at: Option<Instant> = None;
    let mut last_runtime_broadcast = Instant::now() - Duration::from_secs(1);

    macro_rules! sync_runtime {
        () => {{
            let connected = mode == "mock"
                || (mode == "live"
                    && matches!(
                        current_status.get("code").and_then(Value::as_str),
                        Some("connected" | "stale")
                    ));
            let replay_summary = replay
                .as_ref()
                .map(ReplayRuntime::summary)
                .unwrap_or_else(|| json!({ "active": false }));
            let mut runtime = runtime_json(
                &mode,
                &source_label,
                connected,
                &current_status,
                &recording_status,
                &replay_summary,
                &default_record_directory,
                default_segment_mb,
                default_display_port,
                display_host.as_deref(),
                mock_available,
                last_error.as_deref(),
            );
            runtime["passphrase_saved"] = json!(saved.is_some());
            runtime["config_error"] = json!(config_error);
            hub.set_runtime(runtime).await;
        }};
    }

    sync_runtime!();

    let mut flush_tick = tokio::time::interval(FLUSH_TICK_INTERVAL);
    flush_tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
    flush_tick.tick().await;
    let mut replay_tick = tokio::time::interval(REPLAY_TICK_INTERVAL);
    replay_tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
    replay_tick.tick().await;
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
            command = controls.recv() => {
                let Some(command) = command else {
                    break;
                };
                match command {
                    ControlCommand::ForgetPassphrase => {
                        if let Some(stream) = active.as_mut() {
                            stream.save_on_first_frame = None;
                        }
                        match config::path().and_then(|path| config::save(&path, None)) {
                            Ok(()) => {
                                saved = None;
                                config_error = None;
                            }
                            Err(error) => config_error = Some(format!("清除口令失败：{error}")),
                        }
                    }
                    ControlCommand::ConnectLive { passphrase } => {
                        let parsed = if passphrase.is_empty() {
                            saved.clone()
                        } else {
                            Passphrase::parse(&passphrase).ok().flatten()
                        };
                        let Some(parsed) = parsed else {
                            last_error = Some("请输入有效的遥测口令".to_owned());
                            sync_runtime!();
                            continue;
                        };
                        if let Some(stream) = active.take() {
                            stream.abort();
                        }
                        replay = None;
                        stop_recording(&mut recorder, &mut recording_status);
                        generation = generation.wrapping_add(1);
                        published_snapshot = None;
                        pending_snapshot = None;
                        terminal_pending_snapshot = None;
                        last_publish_at = None;
                        last_terminal_update_at = None;
                        recent_events.clear();
                        frame_times.clear();
                        frames_received = 0;
                        last_frame_at = None;
                        let mut stream = spawn_stream_source(
                            "127.0.0.1:2942".to_owned(),
                            parsed,
                            generation,
                            source_tx.clone(),
                        );
                        if !passphrase.is_empty() {
                            stream.save_on_first_frame = Some(passphrase);
                        }
                        active = Some(stream);
                        mode = "live".to_owned();
                        source_label = "实时遥测".to_owned();
                        current_status = status_json(&ConnectionStatus::Connecting);
                        current_meta = meta_json(None, "live", None);
                        last_error = None;
                        hub.set_actions(Vec::new()).await;
                        hub.set_link(None).await;
                        hub.publish_snapshot(json!({}), current_meta.clone(), current_status.clone()).await;
                    }
                    ControlCommand::ConnectMock => {
                        if let Some(mock) = mock_endpoint.clone() {
                            if let Some(stream) = active.take() {
                                stream.abort();
                            }
                            replay = None;
                            stop_recording(&mut recorder, &mut recording_status);
                            generation = generation.wrapping_add(1);
                            published_snapshot = None;
                            pending_snapshot = None;
                            terminal_pending_snapshot = None;
                            last_publish_at = None;
                            last_terminal_update_at = None;
                            recent_events.clear();
                            frame_times.clear();
                            frames_received = 0;
                            last_frame_at = None;
                            active = Some(spawn_stream_source(
                                mock.addr,
                                mock.passphrase,
                                generation,
                                source_tx.clone(),
                            ));
                            mode = "mock".to_owned();
                            source_label = "模拟遥测".to_owned();
                            current_status = status_json(&ConnectionStatus::Connecting);
                            current_meta = meta_json(None, "mock", None);
                            last_error = None;
                            hub.set_actions(Vec::new()).await;
                            hub.set_link(None).await;
                            hub.publish_snapshot(json!({}), current_meta.clone(), current_status.clone()).await;
                        } else {
                            last_error = Some("当前进程未启用 --mock".to_owned());
                        }
                    }
                    ControlCommand::Demo | ControlCommand::Disconnect => {
                        if let Some(stream) = active.take() {
                            stream.abort();
                        }
                        replay = None;
                        stop_recording(&mut recorder, &mut recording_status);
                        generation = generation.wrapping_add(1);
                        let demo = matches!(command, ControlCommand::Demo);
                        mode = String::from(if demo { "demo" } else { "idle" });
                        source_label = String::from(if demo { "交互 Demo" } else { "未连接" });
                        current_status = idle_status_json();
                        current_meta = meta_json(None, &mode, None);
                        frames_received = 0;
                        frame_times.clear();
                        last_frame_at = None;
                        recent_events.clear();
                        last_error = None;
                        hub.set_actions(Vec::new()).await;
                        hub.set_link(None).await;
                        published_snapshot = Some(json!({}));
                        pending_snapshot = None;
                        terminal_pending_snapshot = None;
                        last_publish_at = None;
                        last_terminal_update_at = None;
                        hub.publish_snapshot(json!({}), current_meta.clone(), current_status.clone()).await;
                    }
                    ControlCommand::StartReplay { path, speed } => {
                        if let Some(stream) = active.take() {
                            stream.abort();
                        }
                        stop_recording(&mut recorder, &mut recording_status);
                        generation = generation.wrapping_add(1);
                        pending_snapshot = None;
                        terminal_pending_snapshot = None;
                        last_publish_at = None;
                        last_terminal_update_at = None;
                        recent_events.clear();
                        frame_times.clear();
                        frames_received = 0;
                        last_frame_at = None;
                        last_error = None;
                        hub.set_actions(Vec::new()).await;
                        hub.set_link(None).await;
                        // Release the previous decoded flight before loading a multi-part one.
                        replay = None;
                        mode = "loading".to_owned();
                        source_label = "正在载入回放".to_owned();
                        current_status = json!({"code": "loading"});
                        sync_runtime!();
                        let input = path.clone();
                        let loaded = tokio::task::spawn_blocking(move || replay::load_recording(&input))
                            .await
                            .unwrap_or_else(|error| Err(format!("载入回放失败: {error}")));
                        match loaded {
                            Ok(recording) => {
                                let label = recording
                                    .path
                                    .file_name()
                                    .and_then(|value| value.to_str())
                                    .unwrap_or("recording")
                                    .to_owned();
                                let mut player = ReplayRuntime::new(recording, speed.clamp(0.25, 32.0));
                                let (snapshot, meta) = player.snapshot_at_position();
                                let frame_count = player.recording.frames.len();
                                let stage_count = player.recording.stages.len();
                                replay = Some(player);
                                mode = "replay".to_owned();
                                source_label = label.clone();
                                current_status = replay_status_json();
                                current_meta = meta;
                                hub.publish_snapshot(snapshot.clone(), current_meta.clone(), current_status.clone()).await;
                                published_snapshot = Some(snapshot);
                                last_publish_at = Some(Instant::now());
                                last_terminal_update_at = Some(Instant::now());
                                eprintln!("Replay loaded: {} ({frame_count} frames, {stage_count} stages)", path.display());
                            }
                            Err(error) => {
                                replay = None;
                                mode = "idle".to_owned();
                                source_label = "未连接".to_owned();
                                current_status = idle_status_json();
                                current_meta = meta_json(None, "idle", None);
                                last_error = Some(error.clone());
                                published_snapshot = Some(json!({}));
                                hub.publish_snapshot(json!({}), current_meta.clone(), current_status.clone()).await;
                            }
                        }
                    }
                    ControlCommand::ReplayPlay => {
                        if let Some(player) = replay.as_mut() {
                            if player.ended || player.position + 1 >= player.recording.frames.len() {
                                player.position = 0;
                                player.ended = false;
                                player.recent_events.clear();
                                let (snapshot, meta) = player.snapshot_at_position();
                                pending_snapshot = Some(snapshot);
                                terminal_pending_snapshot = pending_snapshot.clone();
                                current_meta = meta;
                                last_publish_at = None;
                            }
                            player.playing = true;
                            player.next_due = Some(Instant::now() + player.delay_after_current());
                        }
                    }
                    ControlCommand::ReplayPause => {
                        if let Some(player) = replay.as_mut() {
                            player.playing = false;
                            player.next_due = None;
                        }
                    }
                    ControlCommand::ReplaySetSpeed { speed } => {
                        if let Some(player) = replay.as_mut() {
                            player.speed = speed.clamp(0.25, 32.0);
                            if player.playing {
                                player.next_due = Some(Instant::now() + player.delay_after_current());
                            }
                        }
                    }
                    ControlCommand::ReplaySeekFrame { index } => {
                        if let Some(player) = replay.as_mut() {
                            let maximum = player.recording.frames.len().saturating_sub(1);
                            let target = index.min(maximum);
                            if target != player.position {
                                player.position = target;
                                player.recent_events.clear();
                                let (snapshot, meta) = player.snapshot_at_position();
                                pending_snapshot = Some(snapshot);
                                terminal_pending_snapshot = pending_snapshot.clone();
                                current_meta = meta;
                                last_publish_at = None;
                            }
                            player.ended = false;
                            if player.playing {
                                player.next_due = Some(Instant::now() + player.delay_after_current());
                            }
                        }
                    }
                    ControlCommand::ReplaySeekStage { stage } => {
                        if let Some(player) = replay.as_mut() {
                            if let Some(target) = player.recording.stages.get(stage).map(|stage| stage.index) {
                                player.position = target.min(player.recording.frames.len().saturating_sub(1));
                                player.recent_events.clear();
                                let (snapshot, meta) = player.snapshot_at_position();
                                pending_snapshot = Some(snapshot);
                                terminal_pending_snapshot = pending_snapshot.clone();
                                current_meta = meta;
                                player.ended = false;
                                last_publish_at = None;
                                if player.playing {
                                    player.next_due = Some(Instant::now() + player.delay_after_current());
                                }
                            }
                        }
                    }
                    ControlCommand::StopReplay => {
                        replay = None;
                        mode = "idle".to_owned();
                        source_label = "未连接".to_owned();
                        current_status = idle_status_json();
                        current_meta = meta_json(None, "idle", None);
                        published_snapshot = Some(json!({}));
                        pending_snapshot = None;
                        terminal_pending_snapshot = None;
                        last_publish_at = None;
                        last_terminal_update_at = None;
                        hub.publish_snapshot(json!({}), current_meta.clone(), current_status.clone()).await;
                    }
                    ControlCommand::StartRecording { path, segment_mb } => {
                        if !matches!(mode.as_str(), "live" | "mock") {
                            last_error = Some("只能在实时或模拟遥测连接时录制".to_owned());
                        } else {
                            stop_recording(&mut recorder, &mut recording_status);
                            match RecordingWriter::create(&path, segment_mb) {
                                Ok(writer) => {
                                    recording_status = writer.status();
                                    recorder = Some(writer);
                                    last_error = None;
                                    eprintln!("Recording telemetry to {}.", path.display());
                                }
                                Err(error) => {
                                    recorder = None;
                                    recording_status = json!({
                                        "active": false,
                                        "error": format!("{}: {error}", path.display()),
                                    });
                                    last_error = Some(format!("无法创建录制文件: {error}"));
                                }
                            }
                        }
                    }
                    ControlCommand::StopRecording => {
                        stop_recording(&mut recorder, &mut recording_status);
                    }
                }
                last_runtime_broadcast = Instant::now();
                sync_runtime!();
            }
            event = source_rx.recv() => {
                let Some(event) = event else {
                    break;
                };
                let active_generation = active.as_ref().map(|stream| stream.generation);
                match event {
                    SourceEvent::Status { generation: event_generation, status } if Some(event_generation) == active_generation => {
                        current_status = status_json(&status);
                        if matches!(status, ConnectionStatus::Connected) {
                            last_error = None;
                        } else if matches!(status, ConnectionStatus::Unauthenticated) {
                            last_error = Some("游戏拒绝了遥测口令，请重新输入".to_owned());
                        }
                        let now = Instant::now();
                        let runtime_meta = meta_with_runtime(
                            &current_meta,
                            frames_received,
                            ui_updates,
                            measured_fps(&mut frame_times, now),
                            last_frame_at,
                        );
                        hub.update_status(current_status.clone(), runtime_meta).await;
                        sync_runtime!();
                    }
                    SourceEvent::Actions { generation: event_generation, actions } if Some(event_generation) == active_generation => {
                        hub.set_actions(actions.clone()).await;
                        let entries: Vec<Value> = actions.iter().map(|action| json!({
                            "action_name": action.action_name,
                            "category": action.category,
                            "holdable": action.holdable,
                        })).collect();
                        if let Some(writer) = recorder.as_mut() {
                            let value = json!({
                                "capture_version": 1,
                                "sdk_version": "sc-5.0.4",
                                "source": mode,
                                "record_type": "triggerable_actions",
                                "received_at_unix_ms": unix_ms(),
                                "actions": entries,
                            });
                            match writer.write_value(&value) {
                                Ok(outcome) => {
                                    recording_status = writer.status();
                                    if outcome.rotated {
                                        sync_runtime!();
                                    }
                                }
                                Err(error) => {
                                    let last_file = writer
                                        .status()
                                        .get("current_file")
                                        .cloned()
                                        .unwrap_or(Value::Null);
                                    recorder = None;
                                    recording_status = json!({
                                        "active": false,
                                        "error": error.to_string(),
                                        "current_file": last_file,
                                    });
                                    last_error = Some(format!("录制写入失败: {error}"));
                                    eprintln!("Recording failed: {error}");
                                    sync_runtime!();
                                }
                            }
                        }
                    }
                    SourceEvent::Link { generation: event_generation, link } if Some(event_generation) == active_generation => {
                        hub.set_link(link).await;
                    }
                    SourceEvent::Frame { generation: event_generation, received_at_unix_ms, frame, contract } if Some(event_generation) == active_generation => {
                        if let Some(value) = active.as_mut().and_then(|stream| stream.save_on_first_frame.take()) {
                            match config::path().and_then(|path| config::save(&path, Some(&value))) {
                                Ok(()) => {
                                    saved = Passphrase::parse(&value).ok().flatten();
                                    config_error = None;
                                }
                                Err(error) => config_error = Some(format!("口令保存失败：{error}")),
                            }
                            sync_runtime!();
                        }
                        let now = Instant::now();
                        frames_received = frames_received.wrapping_add(1);
                        last_frame_at = Some(now);
                        frame_times.push_back(now);
                        prune_frame_times(&mut frame_times, now);

                        if let Some(writer) = recorder.as_mut() {
                            match frame_json(frame.as_ref(), &mode) {
                                Ok(value) => match writer.write_value(&value) {
                                    Ok(outcome) => {
                                        recording_status = writer.status();
                                        if outcome.rotated {
                                            sync_runtime!();
                                        }
                                    }
                                    Err(error) => {
                                        let last_file = writer
                                            .status()
                                            .get("current_file")
                                            .cloned()
                                            .unwrap_or(Value::Null);
                                        recorder = None;
                                        recording_status = json!({
                                            "active": false,
                                            "error": error.to_string(),
                                            "current_file": last_file,
                                        });
                                        last_error = Some(format!("录制写入失败: {error}"));
                                        eprintln!("Recording failed: {error}");
                                        sync_runtime!();
                                    }
                                },
                                Err(error) => {
                                    last_error = Some(format!("录制编码失败: {error}"));
                                    eprintln!("Recording encode failed: {error}");
                                    sync_runtime!();
                                }
                            }
                        }

                        recent_events.extend(frame_events(frame.as_ref(), received_at_unix_ms));
                        if recent_events.len() > RECENT_EVENT_LIMIT {
                            let overflow = recent_events.len() - RECENT_EVENT_LIMIT;
                            recent_events.drain(..overflow);
                        }
                        let snapshot = snapshot_json(frame.as_ref(), contract.as_ref(), &recent_events);
                        pending_snapshot = Some(snapshot.clone());
                        terminal_pending_snapshot = Some(snapshot);
                        current_meta = meta_json(Some(frame.as_ref()), &mode, Some(received_at_unix_ms));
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
                    _ => {}
                }
            }
            _ = replay_tick.tick(), if replay.as_ref().is_some_and(|player| player.playing) => {
                let now = Instant::now();
                let mut steps = 0_usize;
                let mut ended = false;
                while steps < REPLAY_MAX_STEPS_PER_TICK {
                    let Some(player) = replay.as_mut() else {
                        break;
                    };
                    if !player.playing {
                        break;
                    }
                    let due = player.next_due.unwrap_or(now);
                    if now < due {
                        break;
                    }
                    if player.position + 1 >= player.recording.frames.len() {
                        player.playing = false;
                        player.ended = true;
                        player.next_due = None;
                        ended = true;
                        break;
                    }
                    player.position += 1;
                    let (snapshot, meta) = player.snapshot_at_position();
                    let delay = player.delay_after_current();
                    player.next_due = Some(due + delay);
                    pending_snapshot = Some(snapshot.clone());
                    terminal_pending_snapshot = Some(snapshot);
                    current_meta = meta;
                    last_frame_at = Some(now);
                    steps += 1;
                }
                if steps > 0 || ended {
                    last_frame_at = Some(now);
                    let runtime_meta = meta_with_runtime(
                        &current_meta,
                        frames_received,
                        ui_updates,
                        None,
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
                    if ended || last_runtime_broadcast.elapsed() >= Duration::from_millis(50) {
                        last_runtime_broadcast = Instant::now();
                        sync_runtime!();
                    }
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

    if let Some(stream) = active.take() {
        stream.abort();
    }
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

    let mock_endpoint = match &_mock {
        Some(server) => Some(MockEndpoint {
            addr: server.addr().to_string(),
            passphrase: Passphrase::parse("mock")?.ok_or("The mock passphrase is empty.")?,
        }),
        None => None,
    };
    let env_passphrase = match &mock_endpoint {
        Some(_) => None,
        None => match std::env::var("SC_TELEMETRY_PASSPHRASE") {
            Ok(value) => Passphrase::parse(&value)?,
            Err(_) if cli.ui => None,
            Err(_) => {
                return Err(
                    "Set SC_TELEMETRY_PASSPHRASE to the passphrase shown in the game, or start with --ui to enter it on the page."
                        .into(),
                );
            }
        },
    };

    if cli.ui || cli.terminal || cli.terminal_serial.is_some() {
        run_ui(&cli, mock_endpoint, env_passphrase).await
    } else if let Some(mock) = mock_endpoint {
        run_capture(&mock.addr, &mock.passphrase, "mock").await
    } else {
        let passphrase = env_passphrase.ok_or(
            "Set SC_TELEMETRY_PASSPHRASE to the passphrase shown in the game, or start with --ui to enter it on the page.",
        )?;
        run_capture("127.0.0.1:2942", &passphrase, "live").await
    }
}
