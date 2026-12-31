mod legacy;
mod mdns;
mod notifications;
mod publish;
mod recording;
mod replay;
mod settings;
mod source;
mod status;
mod transport;

use std::collections::VecDeque;
use std::error::Error;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use sc_telemetry_client::{ConnectionStatus, Passphrase};
use sc_telemetry_mock::{sample_frames, MockServer};
use serde_json::{json, Value};
use tokio::sync::{mpsc, watch};
use tokio::time::MissedTickBehavior;

use crate::capture::RecordingWriter;
use crate::cli::Cli;
use crate::config;
use crate::hub::{ControlCommand, UiHub};
use crate::launcher;
use crate::telemetry::meta_json;
use publish::{FLUSH_TICK_INTERVAL, HEARTBEAT_INTERVAL};
use recording::stop_recording;
use replay::{ReplayRuntime, REPLAY_TICK_INTERVAL};
use source::{spawn_stream_source, telemetry_address, ActiveStream, MockEndpoint, SourceEvent};
use status::{idle_status_json, measured_fps, meta_with_runtime, status_json};
use transport::{
    bind_control_listener, start_display_listener, start_pad_listener, start_serial_task,
};

pub struct Service {
    hub: UiHub,
    controls: mpsc::UnboundedReceiver<ControlCommand>,
    control_port: u16,
    mock_endpoint: Option<MockEndpoint>,
    config_path: Option<PathBuf>,
    config_error: Option<String>,
    saved: Option<Passphrase>,
    settings: config::Settings,
    notifications: notifications::Settings,
    journey: notifications::Journey,
    detected_host: Option<String>,
    discovery: mdns::Discovery,
    display_error: Option<String>,
    display_task: Option<tokio::task::JoinHandle<()>>,
    pad_error: Option<String>,
    pad_task: Option<tokio::task::JoinHandle<()>>,
    serial_shutdown: Option<watch::Sender<bool>>,
    serial_task: Option<tokio::task::JoinHandle<()>>,
    source_tx: mpsc::UnboundedSender<SourceEvent>,
    source_rx: mpsc::UnboundedReceiver<SourceEvent>,
    active: Option<ActiveStream>,
    replay: Option<ReplayRuntime>,
    recorder: Option<RecordingWriter>,
    recording_status: Value,
    mode: String,
    source_label: String,
    current_status: Value,
    current_meta: Value,
    last_error: Option<String>,
    generation: u64,
    recent_events: Vec<Value>,
    frame_times: VecDeque<Instant>,
    frames_received: u64,
    ui_updates: u64,
    last_frame_at: Option<Instant>,
    published_snapshot: Option<Value>,
    pending_snapshot: Option<Value>,
    terminal_pending_snapshot: Option<Value>,
    last_publish_at: Option<Instant>,
    last_terminal_update_at: Option<Instant>,
    last_runtime_broadcast: Instant,
}

pub(crate) fn open_control_page(url: &str) {
    transport::open_control_page(url);
}

impl Service {
    async fn new(
        cli: &Cli,
        mock_endpoint: Option<MockEndpoint>,
        state: Option<Arc<launcher::ServiceState>>,
    ) -> Result<Self, Box<dyn Error>> {
        let hub = UiHub::new();
        let controls = hub
            .take_control_receiver()
            .ok_or("telemetry control receiver was already taken")?;
        let control_listener = bind_control_listener(cli).await?;
        let control_addr = control_listener.local_addr()?;
        let control_port = control_addr.port();
        let control_hub = hub.clone();
        tokio::spawn(async move {
            crate::server::serve_control(control_listener, control_hub).await;
        });
        let control_url = format!("http://{control_addr}/");
        println!("SC Hub control: {control_url}");
        println!("SC Pad observer: http://{control_addr}/observer/");
        if let Some(state) = &state {
            state.set_control_url(control_url.clone());
        }

        let mut config_error = None;
        let config_path = match config::path() {
            Ok(path) => Some(path),
            Err(error) => {
                config_error = Some(format!("配置路径不可用：{error}"));
                None
            }
        };
        let saved = config_path
            .as_deref()
            .and_then(|path| match config::load(path) {
                Ok(value) => Some(value),
                Err(error) => {
                    config_error = Some(format!("配置读取失败：{error}"));
                    None
                }
            })
            .flatten();
        let settings = config_path
            .as_deref()
            .and_then(|path| match config::load_settings(path) {
                Ok(value) => Some(value),
                Err(error) => {
                    config_error = Some(format!("配置读取失败：{error}"));
                    None
                }
            })
            .unwrap_or_default();

        let notifications = config_path
            .as_deref()
            .map(notifications::Settings::load)
            .transpose()
            .unwrap_or_else(|error| {
                config_error.get_or_insert(format!("消息通知已关闭：{error}"));
                None
            })
            .unwrap_or_default();

        let mut display_error: Option<String> = None;
        let display_task = match start_display_listener(&hub, settings.display_port).await {
            Ok(task) => {
                println!("Display page: http://127.0.0.1:{}/", settings.display_port);
                Some(task)
            }
            Err(error) => {
                display_error = Some(error.clone());
                eprintln!("{error}");
                None
            }
        };
        let mut pad_error: Option<String> = None;
        let pad_task = if settings.pad_tcp_enabled {
            match start_pad_listener(&hub, settings.pad_port).await {
                Ok(task) => {
                    println!("SC Pad terminal: tcp://127.0.0.1:{}", settings.pad_port);
                    Some(task)
                }
                Err(error) => {
                    pad_error = Some(error.clone());
                    eprintln!("{error}");
                    None
                }
            }
        } else {
            None
        };
        let mut serial_shutdown: Option<watch::Sender<bool>> = None;
        let mut serial_task: Option<tokio::task::JoinHandle<()>> = None;
        if settings.pad_serial_enabled {
            let (shutdown, task) =
                start_serial_task(&hub, settings.pad_serial_port.clone(), settings.pad_baud);
            serial_shutdown = Some(shutdown);
            serial_task = Some(task);
        }

        let (source_tx, source_rx) = mpsc::unbounded_channel::<SourceEvent>();
        let mut active: Option<ActiveStream> = None;
        let mut mode = "idle".to_string();
        let mut source_label = "未连接".to_string();
        let mut current_status = idle_status_json();
        let mut current_meta = meta_json(None, "idle", None);
        let mut generation = 0_u64;
        if let Some(passphrase) = saved.clone() {
            generation = generation.wrapping_add(1);
            active = Some(spawn_stream_source(
                telemetry_address(&settings),
                passphrase,
                generation,
                source_tx.clone(),
            ));
            mode = "live".to_string();
            source_label = "实时遥测".to_string();
            current_status = status_json(&ConnectionStatus::Connecting);
            current_meta = meta_json(None, "live", None);
        }
        hub.update_status(current_status.clone(), current_meta.clone())
            .await;
        eprintln!("Telemetry control UI is ready. Press Ctrl+C to stop.");

        Ok(Self {
            hub,
            controls,
            control_port,
            mock_endpoint,
            config_path,
            config_error,
            saved,
            settings,
            notifications,
            journey: notifications::Journey::default(),
            detected_host: tokio::task::spawn_blocking(transport::local_display_host).await?,
            discovery: mdns::Discovery::default(),
            display_error,
            display_task,
            pad_error,
            pad_task,
            serial_shutdown,
            serial_task,
            source_tx,
            source_rx,
            active,
            replay: None,
            recorder: None,
            recording_status: json!({ "active": false }),
            mode,
            source_label,
            current_status,
            current_meta,
            last_error: None,
            generation,
            recent_events: Vec::new(),
            frame_times: VecDeque::new(),
            frames_received: 0,
            ui_updates: 0,
            last_frame_at: None,
            published_snapshot: None,
            pending_snapshot: None,
            terminal_pending_snapshot: None,
            last_publish_at: None,
            last_terminal_update_at: None,
            last_runtime_broadcast: Instant::now() - Duration::from_secs(1),
        })
    }

    async fn run(
        mut self,
        stop: Option<tokio::sync::oneshot::Receiver<()>>,
    ) -> Result<(), Box<dyn Error>> {
        self.sync_runtime().await;

        let mut discovery_tick = tokio::time::interval(Duration::from_secs(1));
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
        let shutdown = async move {
            match stop {
                Some(receiver) => {
                    let _ = receiver.await;
                }
                None => std::future::pending::<()>().await,
            }
        };
        tokio::pin!(shutdown);

        loop {
            tokio::select! {
                biased;
                result = &mut interrupt => {
                    result?;
                    break;
                }
                _ = &mut shutdown => {
                    break;
                }
                command = self.controls.recv() => {
                    let Some(command) = command else {
                        break;
                    };
                    match command {
                        command @ (ControlCommand::ForgetPassphrase
                            | ControlCommand::ConnectLive { .. }
                            | ControlCommand::ConnectMock
                            | ControlCommand::Demo
                            | ControlCommand::Disconnect) => {
                            self.handle_source_command(command).await;
                        }
                        command @ (ControlCommand::StartReplay { .. }
                            | ControlCommand::ReplayPlay
                            | ControlCommand::ReplayPause
                            | ControlCommand::ReplaySetSpeed { .. }
                            | ControlCommand::ReplaySeekFrame { .. }
                            | ControlCommand::ReplaySeekStage { .. }
                            | ControlCommand::StopReplay) => {
                            self.handle_replay_command(command).await;
                        }
                        ControlCommand::UpdateSettings { settings, reply } => {
                            let result = self.apply_settings(settings).await;
                            let _ = reply.send(result);
                            self.sync_runtime().await;
                        }
                        ControlCommand::SaveNotifications { input, reply } => {
                            let _ = reply.send(self.save_notifications(input).await);
                        }
                        ControlCommand::TestNotification { address, reply } => {
                            self.test_notification(&address, reply);
                        }
                        ControlCommand::SetWideGamut { enabled, reply } => {
                            let mut settings = self.settings.clone();
                            settings.sdr_wide_gamut = enabled;
                            let result = self.apply_settings(settings).await;
                            let _ = reply.send(result);
                            self.sync_runtime().await;
                        }
                        ControlCommand::SetServerDebug { enabled, reply } => {
                            let mut settings = self.settings.clone();
                            settings.show_server_debug = enabled;
                            let result = self.apply_settings(settings).await;
                            let _ = reply.send(result);
                            self.sync_runtime().await;
                        }
                        command @ (ControlCommand::StartRecording { .. }
                            | ControlCommand::StopRecording) => {
                            self.handle_recording_command(command).await;
                        }
                    }
                    self.last_runtime_broadcast = Instant::now();
                    self.sync_runtime().await;
                }
                event = self.source_rx.recv() => {
                    let Some(event) = event else {
                        break;
                    };
                    self.handle_source_event(event).await?;
                }
                _ = replay_tick.tick(), if self.replay.as_ref().is_some_and(|player| player.playing) => {
                    self.tick_replay().await?;
                }
                _ = flush_tick.tick() => {
                    self.flush_pending(true).await?;
                }
                _ = discovery_tick.tick() => {
                    if self.discovery.poll() {
                        self.sync_runtime().await;
                    }
                }
                _ = heartbeat.tick() => {
                    let host = tokio::task::spawn_blocking(transport::local_display_host).await?;
                    if host != self.detected_host {
                        self.detected_host = host;
                        self.sync_runtime().await;
                    }
                    let now = Instant::now();
                    let runtime_meta = meta_with_runtime(
                        &self.current_meta,
                        self.frames_received,
                        self.ui_updates,
                        measured_fps(&mut self.frame_times, now),
                        self.last_frame_at,
                    );
                    self.hub
                        .heartbeat(runtime_meta, self.current_status.clone())
                        .await;
                }
            }
        }

        stop_recording(&mut self.recorder, &mut self.recording_status);
        if let Some(stream) = self.active.take() {
            stream.abort();
        }
        if let Some(shutdown) = self.serial_shutdown.take() {
            let _ = shutdown.send(true);
        }
        Ok(())
    }
}

async fn run_ui(
    cli: &Cli,
    mock_endpoint: Option<MockEndpoint>,
    state: Option<Arc<launcher::ServiceState>>,
    stop: Option<tokio::sync::oneshot::Receiver<()>>,
) -> Result<(), Box<dyn Error>> {
    let service = Service::new(cli, mock_endpoint, state).await?;
    service.run(stop).await
}

pub async fn run_service(
    cli: Cli,
    state: Option<Arc<launcher::ServiceState>>,
    stop: Option<tokio::sync::oneshot::Receiver<()>>,
) -> Result<(), Box<dyn Error>> {
    let mock = MockServer::builder()
        .frames(sample_frames(1000))
        .interval(Duration::from_millis(50))
        .passphrase("mock")
        .start()
        .await;
    let mock_endpoint = Some(MockEndpoint {
        addr: mock.addr().to_string(),
        passphrase: Passphrase::parse("mock")?.ok_or("The mock passphrase is empty.")?,
    });
    run_ui(&cli, mock_endpoint, state, stop).await
}
