//! Keep the GUI unique per configuration. A second launch only signals "show".
use fs2::FileExt;
use std::{
    fs::{self, File},
    io,
    path::{Path, PathBuf},
};

pub(crate) struct Instance {
    _lock: File,
    wake: PathBuf,
}

impl Instance {
    pub(crate) fn acquire() -> io::Result<Option<Self>> {
        Self::open(&crate::config::path()?)
    }

    fn open(config: &Path) -> io::Result<Option<Self>> {
        let mut base = config.as_os_str().to_owned();
        base.push(".launcher");
        let path = PathBuf::from(base);
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let wake = path.with_extension("launcher.show");
        let lock = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path)?;
        match lock.try_lock_exclusive() {
            Ok(()) => Ok(Some(Self { _lock: lock, wake })),
            Err(e) if e.raw_os_error() == fs2::lock_contended_error().raw_os_error() => {
                match File::create_new(wake) {
                    Ok(_) => (),
                    Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
                    Err(e) => return Err(e),
                }
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    pub(super) fn take_wake(&self) -> bool {
        self.wake.exists() && fs::remove_file(&self.wake).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn second_launch_wakes_first_and_exit_releases_lock() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let first = Instance::open(&path).unwrap().unwrap();
        assert!(Instance::open(&path).unwrap().is_none());
        assert!(first.take_wake());
        assert!(!first.take_wake());
        drop(first);
        assert!(Instance::open(&path).unwrap().is_some());
        assert!(!path.exists());
    }
}
