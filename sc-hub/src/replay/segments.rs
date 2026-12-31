use std::path::{Path, PathBuf};

// Only recognize the exact suffix produced by RecordingWriter. Numbers in
// ordinary filenames (including timestamps) never imply a shared recording.
fn segment_key(path: &Path) -> (PathBuf, u32) {
    if let Some((stem, suffix)) = path
        .file_stem()
        .and_then(|s| s.to_str())
        .and_then(|stem| stem.rsplit_once(".part"))
    {
        if let Ok(index) = suffix.parse::<u32>() {
            let base = path.with_file_name(format!(
                "{stem}.{}",
                path.extension().unwrap_or_default().to_string_lossy()
            ));
            if index >= 2 && crate::capture::segmented_path(&base, index) == path {
                return (base, index);
            }
        }
    }
    (path.to_path_buf(), 1)
}

pub(crate) fn is_zip(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
}

// A user can select the raw file just before its ZIP replaces it.
pub(crate) fn resolve_recording_path(path: &Path) -> PathBuf {
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("jsonl"))
        && !path.exists()
    {
        let archive = segment_key(path).0.with_extension("zip");
        if archive.is_file() {
            return archive;
        }
    }
    path.to_path_buf()
}

pub struct SegmentGroup {
    pub paths: Vec<PathBuf>,
    pub incomplete: bool,
}

pub fn recording_groups(directory: &Path) -> Result<Vec<SegmentGroup>, String> {
    let entries = match std::fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("{}: {error}", directory.display())),
    };
    let mut families = std::collections::BTreeMap::<_, Vec<_>>::new();
    let mut groups = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !entry.file_type().is_ok_and(|kind| kind.is_file()) {
            continue;
        }
        if is_zip(&path) {
            groups.push(SegmentGroup {
                paths: vec![path],
                incomplete: false,
            });
            continue;
        }
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("jsonl"))
        {
            continue;
        }
        let (base, index) = segment_key(&path);
        families.entry(base).or_default().push((index, path));
    }
    for mut parts in families.into_values() {
        parts.sort_by_key(|(index, _)| *index);
        let incomplete = parts
            .iter()
            .enumerate()
            .any(|(i, (index, _))| i + 1 != *index as usize);
        // Never silently jump across a missing file. Keep each continuous run playable.
        for run in parts.chunk_by(|left, right| left.0.checked_add(1) == Some(right.0)) {
            groups.push(SegmentGroup {
                paths: run.iter().map(|(_, path)| path.clone()).collect(),
                incomplete,
            });
        }
    }
    Ok(groups)
}
