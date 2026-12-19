# 官方 SDK 遥测采集

需要 Rust 1.88 或更新版本，且 `protoc` 已加入 PATH。SDK 固定在 `sc-5.0.4`。

在仓库根目录执行以下命令即可在 macOS 上启动官方模拟服务并录制。按 Ctrl+C 停止，已写入的行可直接读取。

```sh
cargo run --locked --manifest-path tools/telemetry-capture/Cargo.toml -- --mock > tools/telemetry-capture/mock.jsonl
```

在 Windows 游戏机上开启 Game Telemetry，将游戏设置里的口令设为 `SC_TELEMETRY_PASSPHRASE` 环境变量，再在同一环境的命令提示符中执行以下命令。采集器会连接本机 `127.0.0.1:2942`。遥测流断开时会结束采集，可重新运行开始下一次录制。

```bat
cargo run --locked --manifest-path tools\telemetry-capture\Cargo.toml > tools\telemetry-capture\live.jsonl
```

每行记录一帧，包含接收时间、序号、生命体征和飞行状态摘要。未提供的区段或可选字段为 `null`。起落架和 VTOL 使用官方 Protobuf 枚举编号。完整的已解码消息重新编码为 Protobuf，保存在 `protobuf_base64`，可用同版本 SDK 解读其他字段。采集文件会包含游戏数据，口令只用于认证。
