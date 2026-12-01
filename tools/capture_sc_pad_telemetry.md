# 临时游戏遥测采集

1. 在游戏 PC 上启动 SC Telemetry Deck v0.3.15 Web App，按项目说明启用 LIVE 遥测。 [发布页](https://github.com/Sokren/sc-telemetry-deck/releases/tag/v0.3.15) · [启用说明](https://github.com/Sokren/sc-telemetry-deck/tree/v0.3.15#star-citizen-4103-live--environment-variable)
2. 启动游戏并进入 LIVE，双击同目录的 [capture_sc_pad_telemetry.cmd](capture_sc_pad_telemetry.cmd)。脚本会从当前 Windows 账户的 Web App 设置读取端口和令牌，最多等角色出生 120 秒，收到数据后按约每秒一次持续采样。
3. 第一次可以录 5–10 分钟。步行后坐进驾驶座，收放起落架，试一下灯光和 VTOL，再离开驾驶座。每个状态停留两三秒，便于按秒采样的脚本捕捉变化。
4. 录完切回采集窗口按 `Ctrl+C`。如果 Windows 询问是否终止批处理，输入 `Y` 确认。每条记录会立即写入，停止后从桌面取出 `sc-pad-telemetry-*.jsonl`。

文件每行是一组带 UTC 时间戳的 Web API 响应，包含遥测连接状态、生命体征、飞船仪表和功能状态。访问令牌留在请求头中。

需要到点自动停止时，可以从仓库根目录运行以下命令，例如录 10 分钟。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\capture_sc_pad_telemetry.ps1 -DurationSeconds 600
```
