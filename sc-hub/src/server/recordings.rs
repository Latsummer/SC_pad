use std::{
    fs,
    io::{self, Write as _},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde_json::{json, Value};
use tokio::net::TcpStream;

use super::{
    http::{query_value, request_json, send_control, send_json, HttpRequest},
    Surface,
};
use crate::hub::{ControlCommand, UiHub};

const MAX_SEGMENT_LIST: usize = 200;
const MAX_UPLOAD_UNCOMPRESSED_BYTES: u64 = 2 * 1024 * 1024 * 1024;

pub(super) async fn try_handle(
    stream: &mut TcpStream,
    hub: &UiHub,
    surface: Surface,
    request: &mut HttpRequest,
) -> io::Result<bool> {
    if surface != Surface::Control || request.method != "POST" {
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
            let directory = requested.clone();
            match tokio::task::spawn_blocking(move || list_recordings(&directory)).await? {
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
            if name.contains([':', '\0'])
                || name.contains('/')
                || name.contains('\\')
                || name.contains("..")
            {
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
            let name = if crate::replay::is_zip(Path::new(name)) {
                &name[..name.len() - 4]
            } else {
                name
            };
            let file_name = if Path::new(name)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("jsonl"))
            {
                name.to_owned()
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
            let body = std::mem::take(&mut request.body);
            let upload_name = filename.clone();
            match tokio::task::spawn_blocking(move || {
                store_uploaded_recording(&requested_directory, &upload_name, &body)
            })
            .await?
            {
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
        || filename.contains(['/', ':'])
        || filename.contains('\\')
        || filename.contains("..")
        || filename.contains('\0')
    {
        return Err(UploadError::Invalid(
            "录制文件名无效，请选择 ZIP 或 JSONL 文件".to_string(),
        ));
    }
    if crate::replay::is_zip(Path::new(filename)) {
        let (_, bytes) =
            crate::replay::archive_info(io::Cursor::new(body)).map_err(UploadError::Invalid)?;
        if bytes > MAX_UPLOAD_UNCOMPRESSED_BYTES {
            return Err(UploadError::Invalid(
                "ZIP 内的录制超过 2 GB，请将 ZIP 直接放入保存目录后刷新列表".into(),
            ));
        }
    } else if !filename.to_ascii_lowercase().ends_with(".jsonl") {
        return Err(UploadError::Invalid(
            "只能上传 ZIP 或 JSONL 格式的遥测录制文件".to_string(),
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
    let save = || -> io::Result<()> {
        let mut temp = tempfile::NamedTempFile::new_in(&resolved)?;
        temp.write_all(body)?;
        temp.as_file().sync_all()?;
        temp.persist_noclobber(&target).map_err(|err| err.error)?;
        Ok(())
    };
    if let Err(error) = save() {
        if error.kind() == io::ErrorKind::AlreadyExists {
            return Err(UploadError::Conflict(format!(
                "录制目录中已有同名文件：{filename}"
            )));
        }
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
    'groups: for group in crate::replay::recording_groups(&resolved)? {
        let path = &group.paths[0];
        let part_count = if crate::replay::is_zip(path) {
            // Ignore unrelated ZIP files in a shared recordings directory.
            let Some((count, _)) = fs::File::open(path)
                .ok()
                .and_then(|file| crate::replay::archive_info(file).ok())
            else {
                continue;
            };
            count
        } else {
            group.paths.len()
        };
        let mut size = 0;
        let mut modified_at_ms = 0;
        for part in &group.paths {
            let metadata = match part.metadata() {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue 'groups,
                Err(error) => return Err(format!("{}: {error}", part.display())),
            };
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
            "part_count": part_count,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uploaded_zip_stays_packed_and_lists_its_parts_without_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        let mut writer =
            crate::capture::RecordingWriter::create_with_limit(&dir.path().join("flight.jsonl"), 1)
                .unwrap();
        for time in [1000, 1100] {
            writer
                .write_value(&json!({
                    "received_at_unix_ms": time,
                    "protobuf_base64": "",
                }))
                .unwrap();
        }
        let bytes = fs::read(writer.archive().unwrap()).unwrap();
        let upload = dir.path().join("upload");
        let name = "试飞.ZIP";
        assert!(store_uploaded_recording(&upload, name, &bytes).is_ok());
        let files = list_recordings(&upload).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0]["name"], name);
        assert_eq!(files[0]["part_count"], 2);
        assert_eq!(files[0]["size_bytes"], bytes.len());
        assert_eq!(
            crate::replay::load_recording(&upload.join(name))
                .unwrap()
                .duration_ms,
            100
        );
        assert!(matches!(
            store_uploaded_recording(&upload, name, &bytes),
            Err(UploadError::Conflict(_))
        ));
        assert!(matches!(
            store_uploaded_recording(&upload, "bad.zip", b"invalid"),
            Err(UploadError::Invalid(_))
        ));
        assert!(matches!(
            store_uploaded_recording(&upload, "../escape.zip", &bytes),
            Err(UploadError::Invalid(_))
        ));
        assert_eq!(fs::read(upload.join(name)).unwrap(), bytes);
        assert_eq!(fs::read_dir(upload).unwrap().count(), 1);
    }
}
