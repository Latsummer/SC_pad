use std::{
    fs,
    io::{self, Write as _},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde_json::{json, Value};
use tokio::net::TcpStream;

use super::{
    http::{query_value, request_json, send_control, send_json, HttpRequest},
    Surface,
};
use crate::hub::{ControlCommand, UiHub};

const MAX_SEGMENT_LIST: usize = 200;

pub(super) async fn try_handle(
    stream: &mut TcpStream,
    hub: &UiHub,
    surface: Surface,
    method: &str,
    request: &HttpRequest,
) -> io::Result<bool> {
    if surface != Surface::Control || method != "POST" {
        return Ok(false);
    }

    match request.path.as_str() {
        "/api/recordings" => {
            let input = request_json(request);
            let requested = input
                .get("directory")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .or_else(|| {
                    hub.runtime_snapshot()
                        .pointer("/defaults/record_directory")
                        .and_then(Value::as_str)
                        .map(PathBuf::from)
                })
                .unwrap_or_else(|| PathBuf::from("recordings"));
            match list_recordings(&requested) {
                Ok(files) => {
                    send_json(
                        stream,
                        "200 OK",
                        &json!({
                            "ok": true,
                            "directory": requested,
                            "files": files,
                        }),
                    )
                    .await?;
                }
                Err(error) => {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await?;
                }
            }
        }
        "/api/recordings/start" => {
            let input = request_json(request);
            let directory = input
                .get("directory")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty());
            let name = input
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty());
            let segment_mb = input
                .get("segment_mb")
                .and_then(Value::as_u64)
                .unwrap_or(crate::capture::DEFAULT_SEGMENT_MB);
            let (Some(directory), Some(name)) = (directory, name) else {
                send_json(
                    stream,
                    "400 Bad Request",
                    &json!({"ok": false, "error": "请填写录制目录和文件名"}),
                )
                .await?;
                return Ok(true);
            };
            if name.contains('/') || name.contains('\\') || name.contains("..") {
                send_json(
                    stream,
                    "400 Bad Request",
                    &json!({"ok": false, "error": "文件名不能包含路径"}),
                )
                .await?;
                return Ok(true);
            }
            if let Err(error) = crate::capture::validate_segment_mb(segment_mb) {
                send_json(
                    stream,
                    "400 Bad Request",
                    &json!({"ok": false, "error": error}),
                )
                .await?;
                return Ok(true);
            }
            let file_name = if name.ends_with(".jsonl") {
                name.to_string()
            } else {
                format!("{name}.jsonl")
            };
            send_control(
                stream,
                hub,
                ControlCommand::StartRecording {
                    path: PathBuf::from(directory).join(file_name),
                    segment_mb,
                },
            )
            .await?;
        }
        "/api/recordings/stop" => {
            send_control(stream, hub, ControlCommand::StopRecording).await?;
        }
        "/api/recordings/upload" => {
            let filename = query_value(&request.query, "filename").unwrap_or_default();
            let requested_directory = query_value(&request.query, "directory")
                .filter(|value| !value.trim().is_empty())
                .map(PathBuf::from)
                .or_else(|| {
                    hub.runtime_snapshot()
                        .pointer("/defaults/record_directory")
                        .and_then(Value::as_str)
                        .map(PathBuf::from)
                })
                .unwrap_or_else(|| PathBuf::from("recordings"));
            match store_uploaded_recording(&requested_directory, &filename, &request.body) {
                Ok((path, size_bytes)) => {
                    send_json(
                        stream,
                        "200 OK",
                        &json!({
                            "ok": true,
                            "file": {
                                "name": filename,
                                "path": path,
                                "size_bytes": size_bytes,
                            },
                        }),
                    )
                    .await?;
                }
                Err(UploadError::Invalid(error)) => {
                    send_json(
                        stream,
                        "400 Bad Request",
                        &json!({"ok": false, "error": error}),
                    )
                    .await?;
                }
                Err(UploadError::Conflict(error)) => {
                    send_json(
                        stream,
                        "409 Conflict",
                        &json!({"ok": false, "error": error}),
                    )
                    .await?;
                }
                Err(UploadError::Io(error)) => {
                    send_json(
                        stream,
                        "500 Internal Server Error",
                        &json!({"ok": false, "error": error}),
                    )
                    .await?;
                }
            }
        }
        _ => return Ok(false),
    }
    Ok(true)
}

enum UploadError {
    Invalid(String),
    Conflict(String),
    Io(String),
}

fn store_uploaded_recording(
    directory: &Path,
    filename: &str,
    body: &[u8],
) -> Result<(PathBuf, u64), UploadError> {
    if filename.is_empty()
        || filename.trim() != filename
        || filename.len() > 240
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
        || filename.contains('\0')
    {
        return Err(UploadError::Invalid(
            "录制文件名无效，请选择 .jsonl 文件".to_string(),
        ));
    }
    if !filename.to_ascii_lowercase().ends_with(".jsonl") {
        return Err(UploadError::Invalid(
            "只能上传 .jsonl 格式的遥测录制文件".to_string(),
        ));
    }
    if body.is_empty() {
        return Err(UploadError::Invalid("录制文件是空的".to_string()));
    }

    let resolved = if directory.is_absolute() {
        directory.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|error| UploadError::Io(error.to_string()))?
            .join(directory)
    };
    fs::create_dir_all(&resolved)
        .map_err(|error| UploadError::Io(format!("{}: {error}", resolved.display())))?;
    let target = resolved.join(filename);
    if target.exists() {
        return Err(UploadError::Conflict(format!(
            "录制目录中已有同名文件：{filename}"
        )));
    }

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temp_path = resolved.join(format!(
        ".{filename}.upload-{}-{nonce}.tmp",
        std::process::id()
    ));
    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(body)?;
        file.sync_all()
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp_path);
        return Err(UploadError::Io(format!("保存上传文件失败: {error}")));
    }
    if let Err(error) = fs::rename(&temp_path, &target) {
        let _ = fs::remove_file(&temp_path);
        return Err(UploadError::Io(format!("保存上传文件失败: {error}")));
    }
    Ok((target, body.len() as u64))
}

fn list_recordings(directory: &Path) -> Result<Vec<Value>, String> {
    let resolved = if directory.is_absolute() {
        directory.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(directory)
    };
    let mut files = Vec::new();
    for group in crate::replay::recording_groups(&resolved)? {
        let path = &group.paths[0];
        let mut size = 0;
        let mut modified_at_ms = 0;
        for part in &group.paths {
            let metadata = part
                .metadata()
                .map_err(|error| format!("{}: {error}", part.display()))?;
            size += metadata.len();
            if let Some(time) = metadata
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            {
                modified_at_ms = modified_at_ms.max(time.as_millis() as u64);
            }
        }
        files.push(json!({
            "name": path.file_name().unwrap_or_default().to_string_lossy(),
            "path": path,
            "parts": group.paths,
            "incomplete": group.incomplete,
            "size_bytes": size,
            "modified_at_ms": modified_at_ms,
        }));
    }
    files.sort_by(|left, right| {
        right["modified_at_ms"]
            .as_u64()
            .cmp(&left["modified_at_ms"].as_u64())
    });
    files.truncate(MAX_SEGMENT_LIST);
    Ok(files)
}
