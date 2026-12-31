use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use tempfile::NamedTempFile;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

use super::{segmented_path, RecordingWriter};

struct Part {
    path: PathBuf,
    size: u64,
    modified: SystemTime,
}

impl Part {
    fn check_unchanged(&self) -> io::Result<()> {
        let meta = self.path.symlink_metadata()?;
        if !meta.is_file() || meta.len() != self.size || meta.modified()? != self.modified {
            return Err(io::Error::other(format!(
                "录制分片已变更：{}",
                self.path.display()
            )));
        }
        Ok(())
    }
}

impl RecordingWriter {
    // Run on a blocking worker. Only include parts actually created by this writer.
    pub(crate) fn archive(mut self) -> io::Result<PathBuf> {
        self.file.flush()?;
        drop(self.file);
        self.closed_sizes.push(self.current_bytes);
        let parts = self
            .closed_sizes
            .into_iter()
            .enumerate()
            .map(|(i, size)| {
                let path = segmented_path(&self.base_path, i as u32 + 1);
                let modified = path.symlink_metadata()?.modified()?;
                Ok(Part {
                    path,
                    size,
                    modified,
                })
            })
            .collect::<io::Result<Vec<_>>>()?;
        let target = self.base_path.with_extension("zip");
        let mut temp = NamedTempFile::new_in(target.parent().unwrap_or(Path::new(".")))?;
        let mut zip = ZipWriter::new(BufWriter::new(temp.as_file_mut()));
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for part in &parts {
            part.check_unchanged()?;
            let name = part
                .path
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or_else(|| io::Error::other("录制文件名无效"))?;
            let mut input = File::open(&part.path)?;
            zip.start_file(name, options)?;
            if io::copy(&mut input, &mut zip)? != part.size {
                return Err(io::Error::other("打包期间录制分片大小发生变化"));
            }
        }
        zip.finish()?.flush()?;
        temp.as_file().sync_all()?;
        verify_archive(temp.reopen()?, &parts)?;

        // Publish only a complete ZIP, without replacing a concurrently created file.
        temp.persist_noclobber(&target).map_err(|e| e.error)?;
        for part in parts {
            if let Err(error) = part
                .check_unchanged()
                .and_then(|_| fs::remove_file(&part.path))
            {
                eprintln!(
                    "ZIP 已保存，清理原始分片失败：{}：{error}",
                    part.path.display()
                );
            }
        }
        Ok(target)
    }
}

fn verify_archive(file: File, parts: &[Part]) -> io::Result<()> {
    let mut archive = ZipArchive::new(file)?;
    if archive.len() != parts.len() {
        return Err(io::Error::other("ZIP 分片数量不匹配"));
    }
    let mut decoded = vec![0; 64 * 1024];
    let mut original = vec![0; decoded.len()];
    for (index, part) in parts.iter().enumerate() {
        part.check_unchanged()?;
        let mut entry = archive.by_index(index)?;
        if entry.enclosed_name().as_deref() != part.path.file_name().map(Path::new)
            || entry.size() != part.size
        {
            return Err(io::Error::other("ZIP 分片名称或大小不匹配"));
        }
        let mut source = File::open(&part.path)?;
        // Read through EOF for CRC verification and compare with the original on disk.
        let mut bytes = 0;
        loop {
            let n = entry.read(&mut decoded)?;
            if n == 0 {
                break;
            }
            source.read_exact(&mut original[..n])?;
            if decoded[..n] != original[..n] {
                return Err(io::Error::other("ZIP 分片内容不匹配"));
            }
            bytes += n as u64;
        }
        if bytes != part.size || source.metadata()?.len() != bytes {
            return Err(io::Error::other("ZIP 分片长度校验失败"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_failure_keeps_all_parts_and_does_not_replace_an_existing_zip() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("flight.jsonl");
        let mut writer = RecordingWriter::create_with_limit(&base, 1).unwrap();
        writer.write_value(&serde_json::json!(1)).unwrap();
        writer.write_value(&serde_json::json!(2)).unwrap();
        let target = base.with_extension("zip");
        fs::write(&target, b"keep").unwrap();
        assert_eq!(
            writer.archive().unwrap_err().kind(),
            io::ErrorKind::AlreadyExists
        );
        assert_eq!(fs::read(target).unwrap(), b"keep");
        assert_eq!(fs::read(&base).unwrap(), b"1\n");
        assert_eq!(fs::read(segmented_path(&base, 2)).unwrap(), b"2\n");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 3);
    }

    #[test]
    fn changed_part_stops_archiving_before_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("flight.jsonl");
        let mut writer = RecordingWriter::create_with_limit(&path, 1).unwrap();
        writer.write_value(&serde_json::json!(1)).unwrap();
        writer.write_value(&serde_json::json!(2)).unwrap();
        fs::write(&path, b"changed").unwrap();
        assert!(writer.archive().is_err());
        assert!(!path.with_extension("zip").exists());
        assert_eq!(fs::read(&path).unwrap(), b"changed");
        assert!(segmented_path(&path, 2).is_file());
    }
}
