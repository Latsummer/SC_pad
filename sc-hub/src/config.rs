use sc_telemetry_client::Passphrase;
use serde_json::{Map, Value};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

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
}
