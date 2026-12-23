use sc_telemetry_client::{ConnectionStatus, Passphrase};
use serde_json::json;

use super::source::{spawn_stream_source, telemetry_address};
use super::status::{idle_status_json, status_json};
use super::transport::{start_display_listener, start_pad_listener, start_serial_task};
use super::Service;
use crate::telemetry::meta_json;

impl Service {
    pub(super) async fn apply_settings(
        &mut self,
        next: crate::config::Settings,
    ) -> Result<(), String> {
        let old = self.settings.clone();
        if next.display_port == self.control_port {
            return Err("展示页端口不能与控制端口相同".into());
        }
        if next.pad_tcp_enabled && next.pad_port == self.control_port {
            return Err("Pad 端口不能与控制端口相同".into());
        }
        next.validate()?;

        let listeners_changed = next.display_port != old.display_port
            || next.pad_tcp_enabled != old.pad_tcp_enabled
            || next.pad_port != old.pad_port
            || self.display_task.is_none()
            || (next.pad_tcp_enabled && self.pad_task.is_none());
        if listeners_changed {
            let restore_display = self.display_task.is_some();
            let restore_pad = self.pad_task.is_some();
            if let Some(task) = self.display_task.take() {
                task.abort();
            }
            if let Some(task) = self.pad_task.take() {
                task.abort();
            }
            match start_display_listener(&self.hub, next.display_port).await {
                Ok(task) => {
                    self.display_task = Some(task);
                    self.display_error = None;
                }
                Err(error) => {
                    self.display_error = Some(error.clone());
                    if restore_display {
                        if let Ok(task) = start_display_listener(&self.hub, old.display_port).await
                        {
                            self.display_task = Some(task);
                            self.display_error = None;
                        }
                    }
                    if restore_pad {
                        if let Ok(task) = start_pad_listener(&self.hub, old.pad_port).await {
                            self.pad_task = Some(task);
                            self.pad_error = None;
                        }
                    }
                    return Err(error);
                }
            }
            if next.pad_tcp_enabled {
                match start_pad_listener(&self.hub, next.pad_port).await {
                    Ok(task) => {
                        self.pad_task = Some(task);
                        self.pad_error = None;
                    }
                    Err(error) => {
                        if let Some(task) = self.display_task.take() {
                            task.abort();
                        }
                        if restore_display {
                            if let Ok(task) =
                                start_display_listener(&self.hub, old.display_port).await
                            {
                                self.display_task = Some(task);
                                self.display_error = None;
                            }
                        }
                        if restore_pad {
                            if let Ok(task) = start_pad_listener(&self.hub, old.pad_port).await {
                                self.pad_task = Some(task);
                                self.pad_error = None;
                            }
                        }
                        if !restore_pad || self.pad_task.is_none() {
                            self.pad_error = Some(error.clone());
                        }
                        return Err(error);
                    }
                }
            } else {
                self.pad_error = None;
            }
        }

        let serial_changed = next.pad_serial_enabled != old.pad_serial_enabled
            || next.pad_serial_port != old.pad_serial_port
            || next.pad_baud != old.pad_baud;
        if serial_changed {
            if let Some(shutdown) = self.serial_shutdown.take() {
                let _ = shutdown.send(true);
            }
            self.serial_task = None;
            if next.pad_serial_enabled {
                let (shutdown, task) =
                    start_serial_task(&self.hub, next.pad_serial_port.clone(), next.pad_baud);
                self.serial_shutdown = Some(shutdown);
                self.serial_task = Some(task);
            }
        }

        self.settings = next.clone();
        if let Some(path) = self.config_path.as_deref() {
            crate::config::save_settings(path, &self.settings)
                .map_err(|error| format!("应用成功，但保存配置失败：{error}"))?;
            self.config_error = None;
        } else {
            let message = "配置路径不可用，设置仅本次运行有效".to_string();
            self.config_error = Some(message.clone());
            return Err(message);
        }

        if (next.telemetry_host != old.telemetry_host || next.telemetry_port != old.telemetry_port)
            && self.mode == "live"
        {
            let credential = self
                .active
                .as_ref()
                .and_then(|stream| stream.save_on_first_frame.clone())
                .and_then(|value| Passphrase::parse(&value).ok().flatten())
                .or_else(|| self.saved.clone());
            if let Some(stream) = self.active.take() {
                stream.abort();
            }
            self.generation = self.generation.wrapping_add(1);
            self.reset_frame_state();
            if let Some(passphrase) = credential {
                self.active = Some(spawn_stream_source(
                    telemetry_address(&self.settings),
                    passphrase,
                    self.generation,
                    self.source_tx.clone(),
                ));
                self.current_status = status_json(&ConnectionStatus::Connecting);
                self.current_meta = meta_json(None, "live", None);
                self.last_error = None;
                self.hub.set_actions(Vec::new()).await;
                self.hub.set_link(None).await;
                self.hub
                    .publish_snapshot(
                        json!({}),
                        self.current_meta.clone(),
                        self.current_status.clone(),
                    )
                    .await;
            } else {
                self.mode = "idle".into();
                self.source_label = "未连接".into();
                self.current_status = idle_status_json();
                self.current_meta = meta_json(None, "idle", None);
                self.last_error = Some("遥测地址已更新，请重新连接实时遥测".into());
            }
        }
        Ok(())
    }
}
