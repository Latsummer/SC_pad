use std::time::Duration;

use serde_json::{json, Value};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, ErrorKind},
    net::TcpStream,
    time::timeout,
};

use crate::hub::{ControlCommand, UiHub};

const CSP: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:";
const MAX_REQUEST_BODY: usize = 64 * 1024;
const MAX_UPLOAD_BODY: usize = 128 * 1024 * 1024;

pub(super) struct HttpRequest {
    pub(super) method: String,
    pub(super) path: String,
    pub(super) query: String,
    pub(super) json_content: bool,
    pub(super) body: Vec<u8>,
}

pub(super) async fn read_request(stream: &mut TcpStream) -> std::io::Result<HttpRequest> {
    let mut request = Vec::with_capacity(2048);
    let mut headers_end = None;
    let mut buffer = [0_u8; 2048];
    while headers_end.is_none() {
        let read = timeout(Duration::from_secs(5), stream.read(&mut buffer))
            .await
            .map_err(|_| std::io::Error::new(ErrorKind::TimedOut, "request timed out"))??;
        if read == 0 {
            break;
        }
        request.extend_from_slice(&buffer[..read]);
        headers_end = request
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .map(|index| index + 4);
        if request.len() > 16 * 1024 && headers_end.is_none() {
            return Err(std::io::Error::new(
                ErrorKind::InvalidData,
                "request headers too large",
            ));
        }
    }
    let Some(headers_end) = headers_end else {
        return Err(std::io::Error::new(
            ErrorKind::UnexpectedEof,
            "incomplete request",
        ));
    };
    let header_text = String::from_utf8_lossy(&request[..headers_end]);
    let mut lines = header_text.lines();
    let mut request_line = lines.next().unwrap_or_default().split_whitespace();
    let method = request_line.next().unwrap_or_default().to_string();
    let target = request_line.next().unwrap_or("/");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let path = path.to_string();
    let query = query.to_string();
    let body_limit = if method == "POST" && path == "/api/recordings/upload" {
        MAX_UPLOAD_BODY
    } else {
        MAX_REQUEST_BODY
    };

    let json_content = lines.clone().any(|line| {
        line.split_once(':').is_some_and(|(name, value)| {
            name.eq_ignore_ascii_case("content-type")
                && value
                    .split(';')
                    .next()
                    .unwrap_or_default()
                    .trim()
                    .eq_ignore_ascii_case("application/json")
        })
    });
    let content_length = lines
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            name.eq_ignore_ascii_case("content-length")
                .then(|| value.trim().parse::<usize>().ok())
                .flatten()
        })
        .unwrap_or(0);
    if content_length > body_limit {
        return Err(std::io::Error::new(
            ErrorKind::InvalidData,
            "request body too large",
        ));
    }
    let mut body = Vec::with_capacity(content_length);
    body.extend_from_slice(&request[headers_end..]);
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let max_read = buffer.len().min(remaining);
        let read = timeout(Duration::from_secs(5), stream.read(&mut buffer[..max_read]))
            .await
            .map_err(|_| std::io::Error::new(ErrorKind::TimedOut, "request body timed out"))??;
        if read == 0 {
            break;
        }
        body.extend_from_slice(&buffer[..read]);
    }
    body.truncate(content_length);
    Ok(HttpRequest {
        method,
        path,
        query,
        json_content,
        body,
    })
}

pub(super) fn request_json(request: &HttpRequest) -> Value {
    serde_json::from_slice(&request.body).unwrap_or_else(|_| json!({}))
}

pub(super) async fn send_json(
    stream: &mut TcpStream,
    status: &str,
    value: &Value,
) -> std::io::Result<()> {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    write_response(
        stream,
        status,
        "application/json; charset=utf-8",
        &body,
        false,
    )
    .await
}

pub(super) async fn send_control(
    stream: &mut TcpStream,
    hub: &UiHub,
    command: ControlCommand,
) -> std::io::Result<()> {
    match hub.send_control(command) {
        Ok(()) => send_json(stream, "200 OK", &json!({"ok": true})).await,
        Err(error) => {
            send_json(
                stream,
                "503 Service Unavailable",
                &json!({"ok": false, "error": error}),
            )
            .await
        }
    }
}

pub(super) fn query_value(query: &str, wanted: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (percent_decode(key) == wanted).then(|| percent_decode(value))
    })
}

fn percent_decode(value: &str) -> String {
    fn hex_digit(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }

    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                decoded.push(b' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                match (hex_digit(bytes[index + 1]), hex_digit(bytes[index + 2])) {
                    (Some(high), Some(low)) => {
                        decoded.push((high << 4) | low);
                        index += 3;
                    }
                    _ => {
                        decoded.push(b'%');
                        index += 1;
                    }
                }
            }
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

pub(super) async fn write_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
    with_csp: bool,
) -> std::io::Result<()> {
    let mut headers = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\
         X-Content-Type-Options: nosniff\r\n",
        body.len()
    );
    if with_csp {
        headers.push_str("Content-Security-Policy: ");
        headers.push_str(CSP);
        headers.push_str("\r\n");
    }
    headers.push_str("\r\n");

    stream.write_all(headers.as_bytes()).await?;
    if !body.is_empty() {
        stream.write_all(body).await?;
    }
    stream.flush().await
}
