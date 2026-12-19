#[cfg(windows)]
mod win;
use std::{
    fs::{self, File},
    io::{self, BufWriter, Write},
    path::Path,
    time::Duration,
};
use zip::{write::SimpleFileOptions, ZipWriter};

const FILES: [&str; 7] = [
    "samples.csv",
    "disks.csv",
    "cores.csv",
    "gpu.csv",
    "events.csv",
    "background.csv",
    "system.txt",
];
type Log = csv::Writer<BufWriter<File>>;
fn logs(dir: &Path) -> io::Result<Vec<Log>> {
    let headers=[
 "time,elapsed_ms,interval_ms,game_pid,available_MiB,commit_MiB,limit_MiB,cache_MiB,cpu_pct,pages_in_s,pages_out_s,pagefile_pct,game_working_MiB,game_private_MiB,game_cpu_pct,self_cpu_pct,self_working_MiB,collect_ms,missed_total,compressed_MiB,pagefile_used_MiB,pagefile_size_MiB",
 "time,disk,read_MiB_s,write_MiB_s,read_latency_ms,write_latency_ms,queue",
 "time,logical_cpu,usage_pct",
 "time,load_pct,memory_controller_pct,used_MiB,total_MiB,temp_C,power_W,graphics_MHz,memory_MHz,query_ms",
 "time,event,detail","time,exe,working_MiB"];
    headers
        .iter()
        .enumerate()
        .map(|(i, h)| {
            let mut w = csv::Writer::from_writer(BufWriter::new(File::create(dir.join(FILES[i]))?));
            w.write_record(h.split(','))?;
            w.flush()?;
            Ok(w)
        })
        .collect()
}
fn pack(dir: &Path) -> io::Result<()> {
    let mut z = ZipWriter::new(File::create(dir.with_extension("zip.part"))?);
    for name in FILES {
        let mut f = File::open(dir.join(name))?;
        z.start_file(
            name,
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
        )?;
        io::copy(&mut f, &mut z)?;
    }
    z.finish()?.flush()?;
    fs::rename(dir.with_extension("zip.part"), dir.with_extension("zip"))
}
fn advance(mut next: Duration, now: Duration) -> (Duration, u64) {
    next += Duration::from_secs(1);
    let skip = if now >= next {
        (now - next).as_secs() + 1
    } else {
        0
    };
    (next + Duration::from_secs(skip), skip)
}
#[cfg(windows)]
fn main() {
    if let Err(e) = win::run() {
        eprintln!("采集出错，已写出的文件会保留：{e}");
        let _ = io::stdin().read_line(&mut String::new());
    }
}
#[cfg(not(windows))]
fn main() {
    eprintln!("Windows x64 only")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn skip_overruns() {
        assert_eq!(
            advance(Duration::ZERO, Duration::from_millis(2300)),
            (Duration::from_secs(3), 2)
        );
        assert_eq!(advance(Duration::ZERO, Duration::from_millis(30)).1, 0);
    }
    #[test]
    fn roundtrip() -> io::Result<()> {
        let d = std::env::temp_dir().join(format!("sc-test-{}", std::process::id()));
        fs::create_dir(&d)?;
        let mut l = logs(&d)?;
        l[4].write_record(["now", "Marker", "测试,1"])?;
        drop(l);
        fs::write(d.join("system.txt"), "test")?;
        pack(&d)?;
        let mut z = zip::ZipArchive::new(File::open(d.with_extension("zip"))?)?;
        assert_eq!(z.len(), 7);
        assert_eq!(
            csv::Reader::from_reader(z.by_name("events.csv")?)
                .records()
                .next()
                .unwrap()?[2]
                .to_owned(),
            "测试,1"
        );
        drop(z);
        fs::remove_file(d.with_extension("zip"))?;
        fs::remove_dir_all(d)
    }
}
