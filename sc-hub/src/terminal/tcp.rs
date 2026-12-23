use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{
        tcp::{OwnedReadHalf, OwnedWriteHalf},
        TcpListener, TcpStream,
    },
    sync::mpsc,
    time::MissedTickBehavior,
};

use super::{
    actions::{handle_action, ActionSource},
    protocol::{
        changed_state_frame, crc16_ccitt, decode_action_payload, FRAME_ACTION, HEADER_SIZE, MAGIC,
        MAX_PAYLOAD_SIZE, PROTOCOL_VERSION, STATE_HEARTBEAT_INTERVAL,
    },
    state::encode_state_payload,
};
use crate::hub::UiHub;

pub(super) async fn write_frame(writer: &mut OwnedWriteHalf, frame: &[u8]) -> std::io::Result<()> {
    writer.write_all(frame).await?;
    writer.flush().await
}

pub(super) async fn push_tcp_state(
    writer: &mut OwnedWriteHalf,
    hub: &UiHub,
    sequence: &mut u32,
    last_payload: &mut Option<Vec<u8>>,
    force: bool,
) -> std::io::Result<()> {
    let (state, meta, status) = hub.terminal_snapshot().await;
    let payload = encode_state_payload(&state, &meta, &status);
    if let Some(frame) = changed_state_frame(sequence, payload, last_payload, force) {
        write_frame(writer, &frame).await?;
    }
    Ok(())
}

async fn handle_connection(stream: TcpStream, hub: UiHub) {
    let _ = stream.set_nodelay(true);
    let (mut reader, mut writer): (OwnedReadHalf, OwnedWriteHalf) = stream.into_split();
    let (sender, mut actions) = mpsc::channel::<(u16, u32)>(32);

    let reader_task = tokio::spawn(async move {
        loop {
            let mut header = [0_u8; HEADER_SIZE];
            if reader.read_exact(&mut header).await.is_err() {
                break;
            }
            if &header[..4] != MAGIC || header[4] != PROTOCOL_VERSION {
                break;
            }
            let frame_type = header[5];
            let length = u16::from_le_bytes([header[6], header[7]]) as usize;
            let crc = u16::from_le_bytes([header[12], header[13]]);
            if length > MAX_PAYLOAD_SIZE {
                break;
            }
            let mut payload = vec![0_u8; length];
            if length > 0 && reader.read_exact(&mut payload).await.is_err() {
                break;
            }
            if crc16_ccitt(&payload) != crc {
                break;
            }
            if frame_type == FRAME_ACTION {
                if let Some(action) = decode_action_payload(&payload) {
                    if sender.send(action).await.is_err() {
                        break;
                    }
                }
            }
        }
    });
    let action_hub = hub.clone();
    let action_task = tokio::spawn(async move {
        while let Some((action, request_id)) = actions.recv().await {
            handle_action(&action_hub, action, request_id, ActionSource::TcpSimulator).await;
        }
    });

    let mut updates = hub.subscribe_terminal_updates();
    let mut sequence = 1_u32;
    let mut last_payload = None;
    let mut heartbeat = tokio::time::interval(STATE_HEARTBEAT_INTERVAL);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            changed = updates.changed() => {
                if changed.is_err() {
                    break;
                }
                if push_tcp_state(&mut writer, &hub, &mut sequence, &mut last_payload, false)
                    .await
                    .is_err()
                {
                    break;
                }
            }
            _ = heartbeat.tick() => {
                if push_tcp_state(&mut writer, &hub, &mut sequence, &mut last_payload, true)
                    .await
                    .is_err()
                {
                    break;
                }
            }
        }
    }
    reader_task.abort();
    action_task.abort();
}

pub async fn serve(listener: TcpListener, hub: UiHub) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let hub = hub.clone();
                tokio::spawn(async move {
                    handle_connection(stream, hub).await;
                });
            }
            Err(error) => {
                eprintln!("Terminal listener error: {error}");
            }
        }
    }
}
