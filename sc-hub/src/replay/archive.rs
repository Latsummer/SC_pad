use std::collections::BTreeMap;
use std::io::{Read, Seek};
use std::path::PathBuf;
use zip::ZipArchive;

use crate::capture::segmented_path;

fn zip_error(error: zip::result::ZipError) -> String {
    format!("无法读取录制 ZIP：{error}")
}

// Read only the directory here. Never extract uploaded file names to disk.
struct ArchiveIndex {
    parts: Vec<(PathBuf, usize)>,
    uncompressed_bytes: u64,
}

fn index_archive<R: Read + Seek>(archive: &ZipArchive<R>) -> Result<ArchiveIndex, String> {
    let mut entries = BTreeMap::new();
    let mut total = 0;
    for i in 0..archive.len() {
        let entry = archive.by_index_data(i).map_err(zip_error)?;
        let path = entry.enclosed_name().ok_or("ZIP 内的文件路径无效")?;
        if entry.is_dir()
            || path.starts_with("__MACOSX")
            || !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("jsonl"))
        {
            continue;
        }
        if !entry.is_file() || entry.encrypted() {
            return Err("ZIP 中包含链接或加密分片".into());
        }
        if entry.size() > 128 * 1024 * 1024 {
            return Err("ZIP 内单个录制分片不能超过 128 MB".into());
        }
        total += entry.size();
        if entries.insert(path, i).is_some() {
            return Err("ZIP 包含重复的录制分片".into());
        }
    }
    // The base name is shorter than every .partNNNN name, even if the user
    // renamed the ZIP or the central directory is in a different order.
    let base = entries
        .keys()
        .min_by_key(|p| p.as_os_str().len())
        .ok_or("ZIP 中没有 JSONL 录制")?;
    let parts = (1..=entries.len())
        .map(|i| {
            let path = segmented_path(base, i as u32);
            let index = entries
                .get(&path)
                .ok_or("ZIP 必须只包含一次录制的完整连续分片")?;
            Ok((path, *index))
        })
        .collect::<Result<_, &str>>()?;
    Ok(ArchiveIndex {
        parts,
        uncompressed_bytes: total,
    })
}

pub(crate) fn archive_info(reader: impl Read + Seek) -> Result<(usize, u64), String> {
    let archive = ZipArchive::new(reader).map_err(zip_error)?;
    let index = index_archive(&archive)?;
    Ok((index.parts.len(), index.uncompressed_bytes))
}

impl super::ReplayBuilder {
    pub(super) fn append_archive(&mut self, reader: impl Read + Seek) -> Result<(), String> {
        let mut archive = ZipArchive::new(reader).map_err(zip_error)?;
        for (path, index) in index_archive(&archive)?.parts {
            let entry = archive.by_index(index).map_err(zip_error)?;
            let size = entry.size();
            // Enforce actual output size too, independent of the ZIP metadata.
            let mut input = entry.take(size + 1);
            self.append(&path, &mut input)?;
            if input.limit() != 1 {
                return Err(format!("{} 解压长度不匹配", path.display()));
            }
        }
        Ok(())
    }
}
