use sc_telemetry_client::Passphrase;
use serde_json::{json, Map, Value};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    pub display_port: u16,
    pub display_host: String,
    pub telemetry_host: String,
    pub telemetry_port: u16,
    pub pad_tcp_enabled: bool,
    pub pad_port: u16,
    pub pad_serial_enabled: bool,
    pub pad_serial_port: String,
    pub pad_baud: u32,
    pub record_directory: String,
    pub record_segment_mb: u64,
    pub sdr_wide_gamut: bool,
    pub show_server_debug: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            display_port: 21919,
            display_host: String::new(),
            telemetry_host: "127.0.0.1".into(),
            telemetry_port: 2942,
            pad_tcp_enabled: false,
            pad_port: 3950,
            pad_serial_enabled: false,
            pad_serial_port: String::new(),
            pad_baud: 921_600,
            record_directory: "recordings".into(),
            record_segment_mb: crate::capture::DEFAULT_SEGMENT_MB,
            sdr_wide_gamut: false,
            show_server_debug: false,
        }
    }
}

impl Settings {
    pub fn from_json(input: &Value) -> Result<Self, String> {
        let object = input
            .as_object()
            .ok_or_else(|| "配置必须是 JSON 对象".to_string())?;
        let defaults = Self::default();
        let string = |key: &str, default: &str| -> Result<String, String> {
            match object.get(key) {
                None => Ok(default.into()),
                Some(Value::String(value)) => Ok(value.trim().into()),
                Some(_) => Err(format!("{key} 必须是字符串")),
            }
        };
        let boolean = |key: &str, default: bool| -> Result<bool, String> {
            match object.get(key) {
                None => Ok(default),
                Some(Value::Bool(value)) => Ok(*value),
                Some(_) => Err(format!("{key} 必须是布尔值")),
            }
        };
        let port = |key: &str, default: u16| -> Result<u16, String> {
            match object.get(key) {
                None => Ok(default),
                Some(value) => value
                    .as_u64()
                    .and_then(|value| u16::try_from(value).ok())
                    .filter(|value| *value > 0)
                    .ok_or_else(|| format!("{key} 必须是 1–65535 的端口号")),
            }
        };
        let number = |key: &str, default: u64| -> Result<u64, String> {
            match object.get(key) {
                None => Ok(default),
                Some(value) => value.as_u64().ok_or_else(|| format!("{key} 必须是正整数")),
            }
        };
        let settings = Self {
            display_port: port("display_port", defaults.display_port)?,
            display_host: string("display_host", &defaults.display_host)?,
            telemetry_host: string("telemetry_host", &defaults.telemetry_host)?,
            telemetry_port: port("telemetry_port", defaults.telemetry_port)?,
            pad_tcp_enabled: boolean("pad_tcp_enabled", defaults.pad_tcp_enabled)?,
            pad_port: port("pad_port", defaults.pad_port)?,
            pad_serial_enabled: boolean("pad_serial_enabled", defaults.pad_serial_enabled)?,
            pad_serial_port: string("pad_serial_port", &defaults.pad_serial_port)?,
            pad_baud: number("pad_baud", defaults.pad_baud as u64).and_then(|value| {
                u32::try_from(value).map_err(|_| "pad_baud 超出范围".to_string())
            })?,
            record_directory: string("record_directory", &defaults.record_directory)?,
            record_segment_mb: number("record_segment_mb", defaults.record_segment_mb)?,
            sdr_wide_gamut: boolean("sdr_wide_gamut", defaults.sdr_wide_gamut)?,
            show_server_debug: boolean("show_server_debug", defaults.show_server_debug)?,
        };
        settings.validate()?;
        Ok(settings)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.display_port == 0 || self.telemetry_port == 0 || self.pad_port == 0 {
            return Err("端口号必须大于 0".into());
        }
        if self.pad_tcp_enabled && self.pad_port == self.display_port {
            return Err("Pad 端口不能与展示页端口相同".into());
        }
        if self.telemetry_host.trim().is_empty() {
            return Err("遥测地址不能为空".into());
        }
        if self.pad_baud == 0 {
            return Err("Pad 波特率必须大于 0".into());
        }
        if self.pad_serial_enabled && self.pad_serial_port.trim().is_empty() {
            return Err("启用串口 Pad 时必须选择串口".into());
        }
        if self.record_directory.trim().is_empty() {
            return Err("录制目录不能为空".into());
        }
        crate::capture::validate_segment_mb(self.record_segment_mb)?;
        Ok(())
    }

    pub fn to_json(&self) -> Value {
        json!({
            "display_port": self.display_port,
            "display_host": self.display_host,
            "telemetry_host": self.telemetry_host,
            "telemetry_port": self.telemetry_port,
            "pad_tcp_enabled": self.pad_tcp_enabled,
            "pad_port": self.pad_port,
            "pad_serial_enabled": self.pad_serial_enabled,
            "pad_serial_port": self.pad_serial_port,
            "pad_baud": self.pad_baud,
            "record_directory": self.record_directory,
            "record_segment_mb": self.record_segment_mb,
            "sdr_wide_gamut": self.sdr_wide_gamut,
            "show_server_debug": self.show_server_debug,
        })
    }
}

pub fn path() -> io::Result<PathBuf> {
    if let Some(path) = env::var_os("SC_HUB_CONFIG").filter(|v| !v.is_empty()) {
        return Ok(path.into());
    }
    #[cfg(windows)]
    let base = env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = env::var_os("HOME").map(|v| PathBuf::from(v).join("Library/Application Support"));
    #[cfg(not(any(windows, target_os = "macos")))]
    let base = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|v| PathBuf::from(v).join(".config")));
    Ok(base
        .ok_or_else(|| io::Error::other("用户配置目录不可用"))?
        .join("sc-hub/config.json"))
}

fn read(path: &Path) -> io::Result<Map<String, Value>> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| io::Error::other("配置文件不是有效的 JSON 对象")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(e),
    }
}

pub fn load(path: &Path) -> io::Result<Option<Passphrase>> {
    match read(path)?.get("passphrase") {
        None => Ok(None),
        Some(Value::String(value)) => Passphrase::parse(value).map_err(io::Error::other),
        _ => Err(io::Error::other("配置中的 passphrase 必须是字符串")),
    }
}

pub fn save(path: &Path, passphrase: Option<&str>) -> io::Result<()> {
    let mut config = read(path)?;
    if let Some(value) = passphrase {
        config.insert("passphrase".into(), Value::String(value.into()));
    } else {
        config.remove("passphrase");
    }
    write(path, &config)
}

pub fn load_settings(path: &Path) -> io::Result<Settings> {
    let config = read(path)?;
    Settings::from_json(&Value::Object(config)).map_err(io::Error::other)
}

pub fn save_settings(path: &Path, settings: &Settings) -> io::Result<()> {
    let mut config = read(path)?;
    for (key, value) in settings.to_json().as_object().into_iter().flatten() {
        config.insert(key.clone(), value.clone());
    }
    write(path, &config)
}

pub(crate) fn load_notifications(path: &Path) -> io::Result<Option<Value>> {
    Ok(read(path)?.remove("notifications"))
}

pub(crate) fn save_notifications(path: &Path, value: Value) -> io::Result<()> {
    let mut config = read(path)?;
    config.insert("notifications".into(), value);
    write(path, &config)
}

fn write(path: &Path, config: &Map<String, Value>) -> io::Result<()> {
    let dir = path
        .parent()
        .filter(|v| !v.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer_pretty(&mut file, &config)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn updates_only_the_passphrase() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("config.json");
        assert!(load(&path)?.is_none());
        fs::write(&path, r#"{"other":42}"#)?;
        save(&path, Some("dummy"))?;
        assert!(load(&path)?.is_some());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path)?.permissions().mode() & 0o077, 0);
        }
        save(&path, None)?;
        assert!(load(&path)?.is_none());
        assert_eq!(read(&path)?["other"], 42);
        fs::write(&path, "broken")?;
        assert!(save(&path, Some("dummy")).is_err());
        assert_eq!(fs::read_to_string(path)?, "broken");
        Ok(())
    }

    #[test]
    fn persists_runtime_settings_without_dropping_passphrase() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("config.json");
        save(&path, Some("dummy"))?;
        let mut settings = Settings::default();
        settings.display_port = 22919;
        settings.telemetry_host = "localhost".into();
        settings.pad_tcp_enabled = true;
        settings.pad_port = 4050;
        settings.pad_serial_enabled = true;
        settings.pad_serial_port = "COM7".into();
        settings.pad_baud = 115_200;
        settings.record_directory = "captures".into();
        settings.record_segment_mb = 72;
        settings.sdr_wide_gamut = true;
        settings.show_server_debug = true;
        save_settings(&path, &settings)?;
        assert_eq!(load_settings(&path)?, settings);
        assert!(load(&path)?.is_some());
        assert_eq!(Settings::from_json(&json!({})), Ok(Settings::default()));
        assert!(Settings::from_json(&json!({"display_port": 0})).is_err());
        assert!(Settings::from_json(&json!({"pad_tcp_enabled": true, "pad_port": 21919})).is_err());
        assert!(Settings::from_json(&json!({"sdr_wide_gamut": "yes"})).is_err());
        assert!(Settings::from_json(&json!({"show_server_debug": "yes"})).is_err());
        Ok(())
    }
}
