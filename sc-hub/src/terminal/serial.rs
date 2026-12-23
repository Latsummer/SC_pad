use std::{
    io::{Read, Write},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

use tokio::{
    sync::{mpsc, watch},
    time::MissedTickBehavior,
};

use super::{
    actions::{handle_action, ActionSource},
    protocol::{changed_state_frame, SerialFrameParser, STATE_HEARTBEAT_INTERVAL},
    state::encode_state_payload,
};
use crate::hub::UiHub;

const SERIAL_RETRY_DELAY: Duration = Duration::from_millis(1500);

pub async fn serve_serial(
    hub: UiHub,
    port_name: String,
    baud_rate: u32,
    mut shutdown: watch::Receiver<bool>,
) {
    loop {
        if *shutdown.borrow() {
            break;
        }
        match serialport::new(&port_name, baud_rate)
            .timeout(Duration::from_millis(50))
            .open()
        {
            Ok(port) => {
                eprintln!("SC Pad terminal serial: {port_name} @ {baud_rate}");
                if let Err(error) = run_serial_connection(port, hub.clone(), shutdown.clone()).await
                {
                    eprintln!("SC Pad terminal serial {port_name} disconnected: {error}");
                }
            }
            Err(error) => {
                eprintln!("SC Pad terminal serial {port_name} unavailable: {error}");
            }
        }
        tokio::select! {
            _ = shutdown.changed() => {}
            _ = tokio::time::sleep(SERIAL_RETRY_DELAY) => {}
        }
    }
}

async fn run_serial_connection(
    mut writer: Box<dyn serialport::SerialPort>,
    hub: UiHub,
    mut shutdown: watch::Receiver<bool>,
) -> Result<(), String> {
    let mut reader = writer.try_clone().map_err(|error| error.to_string())?;
    let (action_sender, mut actions) = mpsc::unbounded_channel::<(u16, u32)>();
    let stop = Arc::new(AtomicBool::new(false));
    let reader_stop = Arc::clone(&stop);
    let _reader_thread = thread::spawn(move || {
        let mut parser = SerialFrameParser::new();
        let mut chunk = [0_u8; 512];
        while !reader_stop.load(Ordering::Relaxed) {
            match reader.read(&mut chunk) {
                Ok(0) => break,
                Ok(count) => {
                    for action in parser.push(&chunk[..count]) {
                        if action_sender.send(action).is_err() {
                            return;
                        }
                    }
                }
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::TimedOut
                            | std::io::ErrorKind::WouldBlock
                            | std::io::ErrorKind::Interrupted
                    ) =>
                {
                    continue;
                }
                Err(_) => break,
            }
        }
    });

    let action_hub = hub.clone();
    let action_task = tokio::spawn(async move {
        while let Some((action, request_id)) = actions.recv().await {
            handle_action(&action_hub, action, request_id, ActionSource::SerialDevice).await;
        }
    });
    let mut updates = hub.subscribe_terminal_updates();
    let mut sequence = 1_u32;
    let mut last_payload = None;
    let mut heartbeat = tokio::time::interval(STATE_HEARTBEAT_INTERVAL);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let result = loop {
        tokio::select! {
            changed = updates.changed() => {
                if changed.is_err() {
                    break Err("terminal update channel closed".to_string());
                }
                let (state, meta, status) = hub.terminal_snapshot().await;
                let payload = encode_state_payload(&state, &meta, &status);
                if let Some(frame) =
                    changed_state_frame(&mut sequence, payload, &mut last_payload, false)
                {
                    if let Err(error) =
                        writer.write_all(&frame).and_then(|()| writer.flush())
                    {
                        break Err(format!("write failed: {error}"));
                    }
                }
            }
            _ = heartbeat.tick() => {
                let (state, meta, status) = hub.terminal_snapshot().await;
                let payload = encode_state_payload(&state, &meta, &status);
                if let Some(frame) =
                    changed_state_frame(&mut sequence, payload, &mut last_payload, true)
                {
                    if let Err(error) =
                        writer.write_all(&frame).and_then(|()| writer.flush())
                    {
                        break Err(format!("write failed: {error}"));
                    }
                }
            }
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    break Err("serial connection stopped".to_string());
                }
            }
        }
    };
    stop.store(true, Ordering::Relaxed);
    action_task.abort();
    result
}
