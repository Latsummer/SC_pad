use serde_json::json;
use tokio::{io::AsyncWriteExt, net::TcpStream, sync::broadcast};

use super::Surface;
use crate::hub::{sse, UiHub};

async fn sync_events(hub: &UiHub, surface: Surface) -> (broadcast::Receiver<String>, String) {
    // Subscribe before reading state so no delta can fall between the two.
    let receiver = match surface {
        Surface::Control => hub.subscribe_control_events(),
        Surface::Display => hub.subscribe_display_events(),
    };
    let snapshot = hub.snapshot().await;
    let runtime = match surface {
        Surface::Control => hub.runtime().await,
        Surface::Display => hub.public_runtime().await,
    };
    let mut message = sse(
        "snapshot",
        &json!({
            "revision": snapshot.revision,
            "state": snapshot.state,
            "meta": snapshot.meta,
            "status": snapshot.status,
        }),
    );
    message.push_str(&sse("runtime", &runtime));
    (receiver, message)
}

pub(super) async fn next_event(
    hub: &UiHub,
    surface: Surface,
    receiver: &mut broadcast::Receiver<String>,
) -> Option<String> {
    match receiver.recv().await {
        Ok(message) => Some(message),
        Err(broadcast::error::RecvError::Lagged(_)) => {
            // The old cursor still points at stale deltas. Replace it along with the baseline.
            let (fresh, message) = sync_events(hub, surface).await;
            *receiver = fresh;
            Some(message)
        }
        Err(broadcast::error::RecvError::Closed) => None,
    }
}

pub(super) async fn serve_events(
    mut stream: TcpStream,
    hub: UiHub,
    surface: Surface,
) -> std::io::Result<()> {
    stream
        .write_all(
            b"HTTP/1.1 200 OK\r\n\
              Content-Type: text/event-stream; charset=utf-8\r\n\
              Cache-Control: no-cache, no-transform\r\n\
              Connection: keep-alive\r\n\
              X-Accel-Buffering: no\r\n\
              X-Content-Type-Options: nosniff\r\n\r\n",
        )
        .await?;

    let (mut receiver, initial) = sync_events(&hub, surface).await;
    stream.write_all(initial.as_bytes()).await?;
    while let Some(message) = next_event(&hub, surface, &mut receiver).await {
        stream.write_all(message.as_bytes()).await?;
    }
    Ok(())
}
