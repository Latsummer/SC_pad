use std::time::Duration;

use sc_telemetry_proto::v1::{QuantumTravelState, VehicleQuantumTravel};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use super::Service;

// Bark caches icons by URL. Update the pinned revision when the app icon changes.
const BARK_ICON: &str = "https://cdn.jsdelivr.net/gh/Latsummer/SC_pad@28180deb76fdad8f13c5a982ef0d4390341a5d29/sc-hub/icons/sc-hub.png";

#[derive(Clone)]
pub(super) struct Settings {
    enabled: bool,
    bark: Option<Bark>,
    arrival: bool,
    lead_seconds: u64,
    ignore_seconds: u64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            bark: None,
            arrival: true,
            lead_seconds: 20,
            ignore_seconds: 30,
        }
    }
}

impl Settings {
    // Missing address keeps the saved device. An explicit empty string removes it.
    fn updated(&self, input: &Value) -> Result<Self, String> {
        let boolean = |key: &str| input[key].as_bool().ok_or("通知开关无效");
        let seconds = |key: &str, min: u64| {
            input[key]
                .as_u64()
                .filter(|s| (min..=3600).contains(s))
                .ok_or_else(|| format!("时间必须是 {min} 到 3600 之间的整数秒"))
        };
        let bark = match input.get("address") {
            None => self.bark.clone(),
            Some(Value::String(s)) if s.trim().is_empty() => None,
            Some(Value::String(s)) => Some(Bark::parse(s)?),
            _ => return Err("Bark 地址无效".into()),
        };
        let enabled = boolean("enabled")?;
        if enabled && bark.is_none() {
            return Err("请先填写 Bark 推送地址".into());
        }
        Ok(Self {
            enabled,
            bark,
            arrival: boolean("arrival")?,
            lead_seconds: seconds("lead_seconds", 1)?,
            ignore_seconds: seconds("ignore_seconds", 0)?,
        })
    }

    pub(super) fn load(path: &std::path::Path) -> Result<Self, String> {
        let stored = crate::config::load_notifications(path).map_err(|_| "无法读取消息通知配置")?;
        let defaults = Self::default();
        match stored {
            Some(value) => defaults.updated(&value),
            None => Ok(defaults),
        }
    }

    pub(super) fn summary(&self) -> Value {
        json!({
            "enabled": self.enabled, "address_saved": self.bark.is_some(),
            "arrival": self.arrival, "lead_seconds": self.lead_seconds,
            "ignore_seconds": self.ignore_seconds,
        })
    }

    fn stored(&self) -> Value {
        let mut value = self.summary();
        value.as_object_mut().unwrap().remove("address_saved");
        if let Some(bark) = &self.bark {
            value["address"] = json!(format!("{}/{}", bark.server, bark.key));
        }
        value
    }
}

impl Service {
    pub(super) async fn save_notifications(&mut self, input: Value) -> Result<(), String> {
        let next = self.notifications.updated(&input)?;
        let path = self.config_path.clone().ok_or("配置路径不可用")?;
        let stored = next.stored();
        tokio::task::spawn_blocking(move || crate::config::save_notifications(&path, stored))
            .await
            .map_err(|_| "消息通知保存任务失败")?
            .map_err(|_| "无法保存消息通知设置，请检查配置文件")?;
        self.notifications = next;
        self.sync_runtime().await;
        Ok(())
    }

    pub(super) fn test_notification(
        &self,
        address: &str,
        reply: oneshot::Sender<Result<(), String>>,
    ) {
        let target = if address.trim().is_empty() {
            self.notifications
                .bark
                .clone()
                .ok_or("请先填写 Bark 推送地址")
        } else {
            Bark::parse(address)
        };
        match target {
            Ok(bark) => {
                tokio::task::spawn_blocking(move || {
                    let _ = reply.send(
                        bark.send("通信测试", "舰长，这里是舰载系统。通信测试完毕，信号正常。"),
                    );
                });
            }
            Err(error) => {
                let _ = reply.send(Err(error.into()));
            }
        }
    }
}

#[derive(Default)]
pub(super) struct Journey {
    initial_eta: Option<f32>,
    notified: bool,
    destination: Option<String>,
}

impl Journey {
    fn observe(&mut self, travel: &VehicleQuantumTravel, settings: &Settings) -> Option<String> {
        if travel.state() != QuantumTravelState::Traveling {
            *self = Self::default();
            return None;
        }
        if self.notified {
            return None;
        }
        if let Some(name) = travel.destination.as_ref().and_then(|d| {
            d.display_name
                .lines()
                .map(str::trim)
                .find(|s| !s.is_empty())
        }) {
            if self.destination.as_deref() != Some(name) {
                self.destination = Some(name.chars().take(100).collect());
            }
        }
        let eta = travel.eta_seconds.filter(|s| s.is_finite() && *s > 0.0)?;
        let initial = *self.initial_eta.get_or_insert(eta);
        if !settings.enabled
            || !settings.arrival
            || initial <= settings.ignore_seconds as f32
            || eta > settings.lead_seconds as f32
        {
            return None;
        }
        self.notified = true;
        let action = match &self.destination {
            Some(name) => format!("抵达{name}"),
            None => "退出量子航行".into(),
        };
        Some(format!(
            "舰长，预计还有 {} 秒{action}，请准备接管飞船。",
            eta.ceil() as u32
        ))
    }

    pub(super) fn check(&mut self, travel: Option<&VehicleQuantumTravel>, settings: &Settings) {
        // A missing frame or ETA is not a new journey.
        let Some(body) = travel.and_then(|q| self.observe(q, settings)) else {
            return;
        };
        if let Some(bark) = settings.bark.clone() {
            tokio::task::spawn_blocking(move || {
                if let Err(error) = bark.send("量子航行即将结束", &body) {
                    eprintln!("量子航行提醒发送失败：{error}");
                }
            });
        }
    }
}

#[derive(Clone)]
struct Bark {
    server: String,
    key: String,
}

impl Bark {
    fn parse(address: &str) -> Result<Self, &'static str> {
        const INVALID: &str = "请填写完整的 Bark 地址，例如 https://api.day.app/设备密钥";
        // Bark's example links may include a sample title and message after the key.
        let (scheme, rest) = address.trim().split_once("://").ok_or(INVALID)?;
        let (authority, path) = rest.split_once('/').ok_or(INVALID)?;
        let host = authority
            .parse::<ureq::http::uri::Authority>()
            .map_err(|_| INVALID)?;
        if authority.contains('@')
            || host.host().is_empty()
            || !(scheme == "https"
                || (scheme == "http" && matches!(host.host(), "127.0.0.1" | "[::1]" | "localhost")))
        {
            return Err(INVALID);
        }
        let key = path.split(['/', '?', '#']).next().unwrap_or_default();
        if key.is_empty()
            || key.len() > 256
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(INVALID);
        }
        Ok(Self {
            server: format!("{scheme}://{authority}"),
            key: key.into(),
        })
    }

    fn send(&self, title: &str, body: &str) -> Result<(), String> {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(5)))
            .max_redirects(0)
            .http_status_as_error(false)
            .build()
            .into();
        let payload = json!({
            "device_key": self.key, "title": format!("SC-Hub · {title}"),
            "body": body, "group": "SC-Hub", "icon": BARK_ICON,
        });
        let mut response = agent
            .post(format!("{}/push", self.server))
            .header("Content-Type", "application/json")
            .send(format!("{payload}").as_bytes())
            .map_err(|_| "无法连接 Bark，请检查地址和网络")?;
        if !response.status().is_success() {
            return Err(format!(
                "Bark 请求失败（HTTP {}）",
                response.status().as_u16()
            ));
        }
        let text = response
            .body_mut()
            .with_config()
            .limit(16 * 1024)
            .read_to_string()
            .map_err(|_| "无法读取 Bark 响应")?;
        let result: Value = serde_json::from_str(&text).map_err(|_| "Bark 响应格式错误")?;
        if result["code"] != 200 {
            return Err("Bark 未接受通知，请检查设备密钥".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn travel(eta: f32) -> VehicleQuantumTravel {
        VehicleQuantumTravel {
            state: QuantumTravelState::Traveling as i32,
            eta_seconds: Some(eta),
            ..Default::default()
        }
    }

    #[test]
    fn reminds_once_per_journey_and_never_reuses_previous_destination() {
        let settings = Settings {
            enabled: true,
            ..Default::default()
        };
        let mut journey = Journey::default();
        let mut start = travel(65.0);
        start.destination = Some(sc_telemetry_proto::v1::LocationName {
            display_name: "斯坦顿星门\nStanton Gateway".into(),
            ..Default::default()
        });
        assert!(journey.observe(&start, &settings).is_none());
        for eta in [Some(20.1), None, Some(f32::NAN), Some(0.0), Some(-2.0)] {
            let mut frame = travel(25.0);
            frame.eta_seconds = eta;
            assert!(journey.observe(&frame, &settings).is_none());
        }
        let body = journey.observe(&travel(19.91), &settings).unwrap();
        assert_eq!(body, "舰长，预计还有 20 秒抵达斯坦顿星门，请准备接管飞船。");
        for eta in [22.0, 20.0, 12.0] {
            assert!(journey.observe(&travel(eta), &settings).is_none());
        }
        let idle = VehicleQuantumTravel {
            state: QuantumTravelState::Idle as i32,
            ..Default::default()
        };
        assert!(journey.observe(&idle, &settings).is_none());
        assert!(journey.observe(&travel(50.0), &settings).is_none());
        let body = journey.observe(&travel(20.0), &settings).unwrap();
        assert_eq!(body, "舰长，预计还有 20 秒退出量子航行，请准备接管飞船。");
    }

    #[test]
    fn applies_short_trip_filter_and_both_switches() {
        let mut settings = Settings::default();
        let mut journey = Journey::default();
        assert!(journey.observe(&travel(90.0), &settings).is_none());
        assert!(journey.observe(&travel(20.0), &settings).is_none());
        settings.enabled = true;
        settings.arrival = false;
        assert!(journey.observe(&travel(10.0), &settings).is_none());
        settings.arrival = true;
        settings.lead_seconds = 15;
        let mut short = Journey::default();
        assert!(short.observe(&travel(30.0), &settings).is_none());
        assert!(short.observe(&travel(14.0), &settings).is_none());
        settings.ignore_seconds = 0;
        let mut allowed = Journey::default();
        assert!(allowed.observe(&travel(16.0), &settings).is_none());
        assert!(allowed.observe(&travel(15.0), &settings).is_some());
    }

    #[test]
    fn only_saves_device_locally_and_preserves_unrelated_settings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let settings = Settings::load(&path).unwrap();
        let mut input = settings.summary();
        input["enabled"] = json!(true);
        assert!(settings.updated(&input).is_err());
        input["address"] = json!("https://api.day.app/device-example/测试?group=other");
        let saved = settings.updated(&input).unwrap();
        crate::config::save_notifications(&path, saved.stored()).unwrap();
        crate::config::save_settings(&path, &crate::config::Settings::default()).unwrap();
        let loaded = Settings::load(&path).unwrap();
        let mut update = loaded.summary();
        assert_eq!(update["address_saved"], true);
        assert!(!format!("{update}").contains("device-example"));
        update["lead_seconds"] = json!(0);
        assert!(loaded.updated(&update).is_err());
        update["lead_seconds"] = json!(12);
        let changed = loaded.updated(&update).unwrap();
        assert_eq!(
            changed.stored()["address"],
            "https://api.day.app/device-example"
        );
        update["enabled"] = json!(false);
        update["address"] = json!("");
        assert!(changed.updated(&update).unwrap().bark.is_none());
        for bad in [
            "https://api.day.app/",
            "https://name@example.org/key",
            "http://example.org/key",
            "invalid",
        ] {
            assert!(Bark::parse(bad).is_err());
        }
    }
}
