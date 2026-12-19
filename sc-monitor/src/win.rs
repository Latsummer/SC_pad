use super::*;
use std::{
    collections::BTreeMap,
    mem::size_of,
    ptr::{null, null_mut},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::Instant,
};
use windows_sys::Win32::{
    Foundation::*,
    System::{
        Console::*, Diagnostics::ToolHelp::*, LibraryLoader::*, Performance::*, ProcessStatus::*,
        Threading::*,
    },
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn stamp() -> String {
    chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, false)
}
fn num(n: f64) -> String {
    format!("{n:.3}")
}
fn mib(n: usize) -> String {
    num(n as f64 / 1048576.)
}
fn event(w: &mut Log, name: &str, detail: &str) -> io::Result<()> {
    w.write_record([&stamp(), name, detail])?;
    w.flush()
}
struct Query {
    q: PDH_HQUERY,
    c: Vec<PDH_HCOUNTER>,
}
impl Drop for Query {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(self.q);
        }
    }
}
impl Query {
    fn new(w: &mut Log) -> io::Result<Self> {
        unsafe {
            let mut q = null_mut();
            if PdhOpenQueryW(null(), 0, &mut q) != 0 {
                return Err(io::Error::other("PDH initialization failed"));
            }
            let mut c = vec![];
            for path in [
                r"\Processor(*)\% Processor Time",
                r"\Memory\Pages Input/sec",
                r"\Memory\Pages Output/sec",
                r"\Paging File(_Total)\% Usage",
                r"\PhysicalDisk(*)\Disk Read Bytes/sec",
                r"\PhysicalDisk(*)\Disk Write Bytes/sec",
                r"\PhysicalDisk(*)\Avg. Disk sec/Read",
                r"\PhysicalDisk(*)\Avg. Disk sec/Write",
                r"\PhysicalDisk(*)\Current Disk Queue Length",
                r"\Memory\Compressed Page Size",
            ] {
                let mut h = null_mut();
                let code = PdhAddEnglishCounterW(q, wide(path).as_ptr(), 0, &mut h);
                if code != 0 {
                    event(w, "CounterUnavailable", &format!("{path} {code:x}"))?;
                    h = null_mut();
                }
                c.push(h);
            }
            PdhCollectQueryData(q);
            Ok(Self { q, c })
        }
    }
    fn single(&self, i: usize, k: f64) -> String {
        unsafe {
            let mut v = PDH_FMT_COUNTERVALUE::default();
            if !self.c[i].is_null()
                && PdhGetFormattedCounterValue(self.c[i], PDH_FMT_DOUBLE, null_mut(), &mut v) == 0
                && v.CStatus <= 1
            {
                num(v.Anonymous.doubleValue * k)
            } else {
                String::new()
            }
        }
    }
    fn array(&self, i: usize, k: f64) -> BTreeMap<String, String> {
        unsafe {
            let mut result = BTreeMap::new();
            let h = self.c[i];
            let (mut bytes, mut count) = (0, 0);
            if h.is_null()
                || PdhGetFormattedCounterArrayW(
                    h,
                    PDH_FMT_DOUBLE,
                    &mut bytes,
                    &mut count,
                    null_mut(),
                ) != PDH_MORE_DATA
            {
                return result;
            }
            let mut buf = vec![0u64; (bytes as usize).div_ceil(8)];
            let p = buf.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
            if PdhGetFormattedCounterArrayW(h, PDH_FMT_DOUBLE, &mut bytes, &mut count, p) != 0 {
                return result;
            }
            for item in std::slice::from_raw_parts(p, count as usize) {
                if item.FmtValue.CStatus > 1 {
                    continue;
                }
                let mut n = 0;
                while *item.szName.add(n) != 0 {
                    n += 1
                }
                let name = String::from_utf16_lossy(std::slice::from_raw_parts(item.szName, n));
                result.insert(name, num(item.FmtValue.Anonymous.doubleValue * k));
            }
            result
        }
    }
}
struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}
fn processes(all: bool) -> io::Result<(u32, Vec<(usize, String)>)> {
    unsafe {
        let h = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if h == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let h = Handle(h);
        let mut e = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as _,
            ..Default::default()
        };
        let mut ok = Process32FirstW(h.0, &mut e);
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut game = 0;
        let mut top = vec![];
        while ok != 0 {
            let name = String::from_utf16_lossy(e.szExeFile.split(|x| *x == 0).next().unwrap());
            if name.eq_ignore_ascii_case("StarCitizen.exe") {
                game = e.th32ProcessID;
                if !all {
                    break;
                }
            } else if all {
                let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, e.th32ProcessID);
                if !p.is_null() {
                    let p = Handle(p);
                    if let Some(m) = memory(p.0) {
                        top.push((m.WorkingSetSize, name));
                    }
                }
            }
            ok = Process32NextW(h.0, &mut e);
        }
        top.sort_unstable_by_key(|a| std::cmp::Reverse(a.0));
        top.truncate(5);
        Ok((game, top))
    }
}
fn memory(h: HANDLE) -> Option<PROCESS_MEMORY_COUNTERS_EX> {
    unsafe {
        let mut m = PROCESS_MEMORY_COUNTERS_EX::default();
        let sz = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        (K32GetProcessMemoryInfo(h, (&mut m as *mut PROCESS_MEMORY_COUNTERS_EX).cast(), sz) != 0)
            .then_some(m)
    }
}
#[derive(Default)]
struct Usage {
    prev: Option<(u64, Instant)>,
}
impl Usage {
    fn sample(&mut self, h: HANDLE, cores: f64) -> String {
        unsafe {
            let mut t = [FILETIME::default(); 4];
            if GetProcessTimes(h, &mut t[0], &mut t[1], &mut t[2], &mut t[3]) == 0 {
                return String::new();
            }
            let ticks = t[2..]
                .iter()
                .map(|x| ((x.dwHighDateTime as u64) << 32) + x.dwLowDateTime as u64)
                .sum::<u64>();
            let now = Instant::now();
            self.prev
                .replace((ticks, now))
                .map(|(old, last)| {
                    num(ticks.saturating_sub(old) as f64
                        / 100000.
                        / (now - last).as_secs_f64()
                        / cores)
                })
                .unwrap_or_default()
        }
    }
}
// NVML uses the C ABI. Resolve from System32 only. The driver may omit individual metrics.
fn gpu_worker(tx: mpsc::SyncSender<Vec<String>>) {
    unsafe {
        let lib = LoadLibraryExW(
            wide("nvml.dll").as_ptr(),
            null_mut(),
            LOAD_LIBRARY_SEARCH_SYSTEM32,
        );
        if lib.is_null() {
            return;
        }
        type Device = *mut std::ffi::c_void;
        macro_rules! sym {
            ($name:literal,$ty:ty) => {
                std::mem::transmute::<FARPROC, Option<$ty>>(GetProcAddress(
                    lib,
                    concat!($name, "\0").as_ptr(),
                ))
            };
        }
        let Some(init) = sym!("nvmlInit_v2", unsafe extern "C" fn() -> i32) else {
            return;
        };
        let Some(get) = sym!(
            "nvmlDeviceGetHandleByIndex_v2",
            unsafe extern "C" fn(u32, *mut Device) -> i32
        ) else {
            return;
        };
        let mut dev = null_mut();
        if init() != 0 || get(0, &mut dev) != 0 {
            return;
        }
        type Val = unsafe extern "C" fn(Device, u32, *mut u32) -> i32;
        let util = sym!(
            "nvmlDeviceGetUtilizationRates",
            unsafe extern "C" fn(Device, *mut u32) -> i32
        );
        let mem = sym!(
            "nvmlDeviceGetMemoryInfo",
            unsafe extern "C" fn(Device, *mut u64) -> i32
        );
        let temp = sym!("nvmlDeviceGetTemperature", Val);
        let power = sym!(
            "nvmlDeviceGetPowerUsage",
            unsafe extern "C" fn(Device, *mut u32) -> i32
        );
        let clock = sym!("nvmlDeviceGetClockInfo", Val);
        loop {
            let start = Instant::now();
            let mut row = vec![String::new(); 10];
            row[0] = stamp();
            let mut u = [0; 2];
            let mut m = [0; 3];
            let mut v = 0;
            if util.is_some_and(|f| f(dev, u.as_mut_ptr()) == 0) {
                row[1] = u[0].to_string();
                row[2] = u[1].to_string()
            }
            if mem.is_some_and(|f| f(dev, m.as_mut_ptr()) == 0) {
                row[3] = mib(m[2] as usize);
                row[4] = mib(m[0] as usize)
            }
            if power.is_some_and(|f| f(dev, &mut v) == 0) {
                row[6] = num(v as f64 / 1000.)
            }
            for (f, i, k) in [(temp, 0, 5), (clock, 0, 7), (clock, 2, 8)] {
                if f.is_some_and(|f| f(dev, i, &mut v) == 0) {
                    row[k] = v.to_string()
                }
            }
            row[9] = num(start.elapsed().as_secs_f64() * 1000.);
            if tx.send(row).is_err() {
                break;
            }
            thread::sleep(Duration::from_secs(2).saturating_sub(start.elapsed()))
        }
        if let Some(shutdown) = sym!("nvmlShutdown", unsafe extern "C" fn() -> i32) {
            shutdown();
        }
    }
}
static STOP: AtomicBool = AtomicBool::new(false);
unsafe extern "system" fn ctrl(code: u32) -> i32 {
    if code <= 1 {
        STOP.store(true, Ordering::Relaxed);
        1
    } else {
        0
    }
}
extern "C" {
    fn _kbhit() -> i32;
    fn _getch() -> i32;
}
fn keys(w: &mut Log) -> io::Result<()> {
    unsafe {
        let mut msg = MSG::default();
        while PeekMessageW(&mut msg, null_mut(), WM_HOTKEY, WM_HOTKEY, PM_REMOVE) != 0 {
            event(w, "Marker", "F8")?;
            println!("已标记 {}", stamp())
        }
        while _kbhit() != 0 {
            match _getch() {
                77 | 109 => {
                    event(w, "Marker", "M")?;
                    println!("已标记 {}", stamp())
                }
                81 | 113 => STOP.store(true, Ordering::Relaxed),
                0 | 224 => {
                    _getch();
                }
                _ => (),
            }
        }
        Ok(())
    }
}
// Windows reports counts in pages. Aggregate without storing any file paths.
unsafe extern "system" fn sum_pages(
    ctx: *mut std::ffi::c_void,
    info: *mut ENUM_PAGE_FILE_INFORMATION,
    _: *const u16,
) -> i32 {
    let totals = &mut *ctx.cast::<[usize; 2]>();
    totals[0] += (*info).TotalInUse;
    totals[1] += (*info).TotalSize;
    1
}

pub fn run() -> io::Result<()> {
    let dir = std::env::current_exe()?.parent().unwrap().join(
        chrono::Local::now()
            .format("SC-Diag-V2-%Y%m%d-%H%M%S-%3f")
            .to_string(),
    );
    fs::create_dir(&dir)?;
    println!(
        "数据目录 {}\n请保持窗口开启，按 Q 结束并打包，M 标记。",
        dir.display()
    );
    let mut l = logs(&dir)?;
    let me = unsafe { GetCurrentProcess() };
    let cores = unsafe { GetActiveProcessorCount(ALL_PROCESSOR_GROUPS) } as f64;
    let hot = unsafe {
        SetPriorityClass(me, BELOW_NORMAL_PRIORITY_CLASS);
        SetConsoleCtrlHandler(Some(ctrl), 1);
        !std::env::args().any(|x| x == "--no-hotkey")
            && RegisterHotKey(null_mut(), 1, MOD_NOREPEAT, VK_F8 as u32) != 0
    };
    if hot {
        println!("游戏中按 F8 标记掉帧。")
    } else {
        println!("全局热键不可用，请在本窗口按 M。")
    }
    let bg = std::env::args().any(|x| x == "--background");
    let mut sys = PERFORMANCE_INFORMATION::default();
    unsafe {
        K32GetPerformanceInfo(&mut sys, size_of::<PERFORMANCE_INFORMATION>() as _);
    }
    fs::write(dir.join("system.txt"),format!("SC Monitor 2.0.1\nstart={}\nlogical_cpus={cores}\nRAM_MiB={}\nhotkey={hot}\nbackground_top5={bg}\n",stamp(),mib(sys.PhysicalTotal*sys.PageSize)))?;
    event(&mut l[4], "Start", "")?;
    let q = Query::new(&mut l[4])?;
    let (tx, rx) = mpsc::sync_channel(8);
    thread::spawn(move || gpu_worker(tx));
    let mut gpu = true;
    let mut pid = 0;
    let mut gone = None;
    let (mut own, mut game) = (Usage::default(), Usage::default());
    let epoch = Instant::now();
    let mut next = Duration::ZERO;
    let mut last = None;
    let mut missed = 0;
    let mut count = 0;
    let mut lifetime = Usage::default();
    lifetime.sample(me, cores);
    let mut max_ms = 0.0_f64;
    loop {
        keys(&mut l[4])?;
        if STOP.load(Ordering::Relaxed) {
            break;
        }
        if epoch.elapsed() < next {
            thread::sleep(Duration::from_millis(50).min(next.saturating_sub(epoch.elapsed())));
            continue;
        }
        let start = Instant::now();
        let elapsed = start - epoch;
        let time = stamp();
        let interval = last
            .replace(start)
            .map(|t| start.duration_since(t).as_millis().to_string())
            .unwrap_or_default();
        let all = bg && count % 30 == 0;
        if let Ok((id, top)) = processes(all) {
            for (size, name) in top {
                l[5].write_record([&time, &name, &mib(size)])?;
            }
            if id != pid {
                if pid != 0 {
                    event(&mut l[4], "GameDisappeared", &pid.to_string())?;
                    gone = Some(start);
                    println!("游戏已退出，60 秒后打包。");
                }
                if id != 0 {
                    event(&mut l[4], "GameDetected", &id.to_string())?;
                    gone = None;
                    println!("已检测到 StarCitizen.exe PID {id}");
                }
                pid = id;
                game = Usage::default();
            }
        }
        let mut row = vec![String::new(); 22];
        row[0] = time.clone();
        row[1] = elapsed.as_millis().to_string();
        row[2] = interval;
        row[3] = pid.to_string();
        unsafe {
            if K32GetPerformanceInfo(&mut sys, size_of::<PERFORMANCE_INFORMATION>() as _) != 0 {
                for (i, n) in [
                    sys.PhysicalAvailable,
                    sys.CommitTotal,
                    sys.CommitLimit,
                    sys.SystemCache,
                ]
                .into_iter()
                .enumerate()
                {
                    row[4 + i] = mib(n * sys.PageSize)
                }
            }
            if pid != 0 {
                let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if !p.is_null() {
                    let p = Handle(p);
                    if let Some(m) = memory(p.0) {
                        row[12] = mib(m.WorkingSetSize);
                        row[13] = mib(m.PrivateUsage);
                    }
                    row[14] = game.sample(p.0, cores);
                }
            }
            if count % 10 == 0 && sys.PageSize > 0 {
                let mut pages = [0usize; 2];
                if K32EnumPageFilesW(Some(sum_pages), pages.as_mut_ptr().cast()) != 0 {
                    row[20] = mib(pages[0] * sys.PageSize);
                    row[21] = mib(pages[1] * sys.PageSize);
                }
            }
            if PdhCollectQueryData(q.q) == 0 {
                for (name, val) in q.array(0, 1.) {
                    if name.starts_with('_') {
                        row[8] = val
                    } else {
                        l[2].write_record([&time, &name, &val])?
                    }
                }
                for i in 1..=3 {
                    row[8 + i] = q.single(i, 1.)
                }
                row[19] = q.single(9, 1. / 1048576.);
                let mut disks = BTreeMap::new();
                for (i, k) in [1. / 1048576., 1. / 1048576., 1000., 1000., 1.]
                    .into_iter()
                    .enumerate()
                {
                    for (name, v) in q.array(i + 4, k) {
                        if !name.starts_with('_') {
                            disks.entry(name).or_insert_with(|| vec![String::new(); 5])[i] = v
                        }
                    }
                }
                for (name, values) in disks {
                    l[1].write_record([time.clone(), name].into_iter().chain(values))?;
                }
            } else {
                event(&mut l[4], "PdhError", "")?
            }
        }
        while gpu {
            match rx.try_recv() {
                Ok(r) => l[3].write_record(r)?,
                Err(mpsc::TryRecvError::Empty) => break,
                Err(_) => {
                    gpu = false;
                    event(&mut l[4], "NVMLUnavailable", "")?;
                    println!("NVML 不可用，继续采集其余指标。")
                }
            }
        }
        row[15] = own.sample(me, cores);
        row[16] = memory(me)
            .map(|m| mib(m.WorkingSetSize))
            .unwrap_or_default();
        let ms = start.elapsed().as_secs_f64() * 1000.;
        max_ms = max_ms.max(ms);
        row[17] = num(ms);
        row[18] = missed.to_string();
        l[0].write_record(&row)?;
        if count % 10 == 0 {
            println!(
                "{}s  PID {}  可用 {} MiB  采集 {} ms  自身 CPU {}% / {} MiB  跳过 {} 次",
                elapsed.as_secs(),
                pid,
                row[4],
                row[17],
                row[15],
                row[16],
                missed
            )
        }
        if count % 15 == 0 {
            for w in &mut l {
                w.flush()?
            }
        }
        count += 1;
        if gone.is_some_and(|t| t.elapsed().as_secs() >= 60) {
            break;
        }
        let (n, skip) = advance(next, epoch.elapsed());
        next = n;
        missed += skip;
    }
    if hot {
        unsafe {
            UnregisterHotKey(null_mut(), 1);
        }
    }
    event(
        &mut l[4],
        "End",
        &format!("samples={count} skipped={missed}"),
    )?;
    for w in &mut l {
        w.flush()?
    }
    drop(l);
    let avg = lifetime.sample(me, cores);
    writeln!(fs::OpenOptions::new().append(true).open(dir.join("system.txt"))?,"samples={count}\nmissed={missed}\navg_monitor_cpu_pct={avg}\nmax_main_collect_ms={max_ms:.2}")?;
    println!("采集期间平均 CPU {avg}% ，错过 {missed} 次采样");
    pack(&dir)?;
    println!("完成！报告为 {}", dir.with_extension("zip").display());
    thread::sleep(Duration::from_secs(3));
    Ok(())
}
