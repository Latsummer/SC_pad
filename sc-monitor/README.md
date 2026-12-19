# SC Monitor V2 · Windows 11 x64

解压到可写文件夹（例如桌面上的独立目录），双击 SC-Monitor.exe，保持窗口开启。可在游戏启动前或运行中打开。无需安装 Rust，不要求管理员权限。没有数字签名。

- 游戏内按 F8 标记掉帧。如果 F8 已有用途，双击 Only-M.cmd 启动，关闭全局热键。热键注册失败会在窗口提示，切回窗口按 M 也能标记。
- 在工具窗口按 Q 结束并生成 ZIP。检测到 StarCitizen.exe 退出 60 秒后也会自动结束，中途重新检测到游戏会继续。未检测到游戏时一直等待。不要直接关窗口。
- EXE 旁生成 SC-Diag-V2-日期-时间.zip 和同名目录。只需分享 ZIP。若意外中断可保留原始目录，最近约 15 秒的记录可能尚未写入。
- 默认只记录游戏 PID、性能数据和时间标记。在 PowerShell 运行 .\SC-Monitor.exe --background 可额外每 30 轮记录工作集最大的五个可查询后台进程的名称和工作集，分享前注意隐私。无联网或自动上传。

## 数据解读

每秒尝试一轮，超时跳过。samples.csv 的 interval_ms 是实际间隔，collect_ms 是主线程查询耗时，不含后续写入或独立 GPU 线程。self_cpu_pct 是采集进程占整机的百分比，system.txt 包含打包前平均值和跳过次数。分页文件容量和用量每 10 轮读取一次。pages_in_s 包含文件映射读取，不能直接视为分页文件读入。压缩页计数器取决于 Windows 版本。

cores.csv 和 disks.csv 按逻辑处理器、物理盘分行。gpu.csv 每约 2 秒读取 NVIDIA 第一块 GPU 整卡的负载、显存、温度、功耗与频率，依赖系统目录中的驱动 NVML。没有数据时检查 events.csv。空值表示未采样或不可用。时间为本机时间，包含时区。

不采集逐帧 FPS、帧时间或插帧数据。标记记的是按键被处理的时间，掉帧恢复后按一次即可。

## 构建

Windows x64 Rust 工具链下运行 cargo build --release --locked。cargo test 验证超时跳过逻辑和报告压缩回读。
