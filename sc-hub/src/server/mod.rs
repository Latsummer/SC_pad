//! Embedded HTTP surfaces for the display, control and observer pages.

mod api;
mod assets;
mod control;
mod display;
mod events;
mod http;
mod recordings;
#[cfg(test)]
mod tests;

use std::io;

use tokio::{
    io::ErrorKind,
    net::{TcpListener, TcpStream},
};

use crate::hub::UiHub;
use http::write_response;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Surface {
    Display,
    Control,
}

pub async fn serve_display(listener: TcpListener, hub: UiHub) {
    serve(listener, hub, Surface::Display).await;
}

pub async fn serve_control(listener: TcpListener, hub: UiHub) {
    serve(listener, hub, Surface::Control).await;
}

async fn serve(listener: TcpListener, hub: UiHub, surface: Surface) {
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let hub = hub.clone();
                tokio::spawn(async move {
                    if let Err(error) = handle_connection(stream, hub, surface).await {
                        if error.kind() != ErrorKind::ConnectionReset
                            && error.kind() != ErrorKind::BrokenPipe
                        {
                            eprintln!("UI connection error: {error}");
                        }
                    }
                });
            }
            Err(error) => {
                eprintln!("{surface:?} listener error: {error}");
            }
        }
    }
}

async fn handle_connection(mut stream: TcpStream, hub: UiHub, surface: Surface) -> io::Result<()> {
    let _ = stream.set_nodelay(true);
    let mut request = http::read_request(&mut stream).await?;
    let method = request.method.as_str();
    let path = request.path.as_str();

    if method != "GET" && method != "POST" {
        return write_response(
            &mut stream,
            "405 Method Not Allowed",
            "text/plain; charset=utf-8",
            b"Method Not Allowed",
            true,
        )
        .await;
    }

    if assets::try_serve(&mut stream, path, surface).await? {
        return Ok(());
    }
    if matches!(path, "/" | "/index.html") && surface == Surface::Display {
        return display::serve_index(&mut stream, &request.query, &hub).await;
    }
    if path == "/events" {
        return events::serve_events(stream, hub, surface).await;
    }
    if api::try_handle(&mut stream, &hub, surface, method, &request).await? {
        return Ok(());
    }
    if control::try_handle(&mut stream, &hub, surface, method, &request).await? {
        return Ok(());
    }
    if recordings::try_handle(&mut stream, &hub, surface, &mut request).await? {
        return Ok(());
    }
    if request.path == "/favicon.ico" {
        return write_response(&mut stream, "204 No Content", "image/x-icon", &[], false).await;
    }
    write_response(
        &mut stream,
        "404 Not Found",
        "text/plain; charset=utf-8",
        b"Not Found",
        false,
    )
    .await
}
