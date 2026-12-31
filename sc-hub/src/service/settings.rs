use sc_telemetry_client::{ConnectionStatus, Passphrase};
use serde_json::json;

use super::source::{spawn_stream_source, telemetry_address};
use super::status::{idle_status_json, status_json};
use super::transport::start_display_listener;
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
        next.validate()?;
        if next.display_port != old.display_port || self.display_task.is_none() {
            let task = start_display_listener(&self.hub, next.display_port).await?;
            if let Some(old_task) = self.display_task.replace(task) {
                old_task.abort();
            }
            self.display_error = None;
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
