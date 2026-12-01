param(
    [ValidateRange(0, 3600)]
    [int]$DurationSeconds = 0,

    [ValidateRange(1, 600)]
    [int]$WaitSeconds = 120,

    [string]$OutputDirectory = [Environment]::GetFolderPath('DesktopDirectory')
)

$ErrorActionPreference = 'Stop'

function Get-DeckSample($Client, [string]$Path) {
    try {
        $response = $Client.GetAsync($Path).GetAwaiter().GetResult()
        try {
            $status = [int]$response.StatusCode
            if (-not $response.IsSuccessStatusCode) {
                return @{ http_status = $status; error = 'http_error' }
            }

            $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            try {
                # A one-item JSON array can be unwrapped by Windows PowerShell 5.1.
                $data = ConvertFrom-Json -InputObject $body
                if ($body.TrimStart() -match '^\[\s*\]$') {
                    $data = @()
                } elseif ($body.TrimStart().StartsWith('[')) {
                    $data = @($data)
                }
                return @{ http_status = $status; data = $data }
            } catch {
                return @{ http_status = $status; error = 'invalid_json' }
            }
        } finally {
            $response.Dispose()
        }
    } catch {
        return @{ http_status = $null; error = 'request_failed' }
    }
}

$client = $null
$writer = $null
try {
    $settingsPath = Join-Path (Join-Path $env:APPDATA 'SC Telemetry Deck') 'settings.json'
    try {
        $settings = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $token = [string]$settings.token
        $port = [int]$settings.port
    } catch {
        throw 'Could not read SC Telemetry Deck settings. Start the v0.3.15 Web App under this Windows account first.'
    }
    if ([string]::IsNullOrWhiteSpace($token) -or $port -lt 1 -or $port -gt 65535) {
        throw 'SC Telemetry Deck settings are missing a usable token or port. Check that the v0.3.15 Web App has started.'
    }

    Add-Type -AssemblyName System.Net.Http
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $handler.UseCookies = $false
    $handler.AllowAutoRedirect = $false
    $client = [System.Net.Http.HttpClient]::new($handler)
    $client.BaseAddress = [Uri]"http://127.0.0.1:$port/"
    $client.Timeout = [TimeSpan]::FromSeconds(2)
    $client.DefaultRequestHeaders.Authorization = [System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $token)

    Write-Host "Waiting up to $WaitSeconds seconds for a spawned character. Keep the Web App running and enter the game."
    $wait = [Diagnostics.Stopwatch]::StartNew()
    do {
        $status = Get-DeckSample $client '/api/v1/status'
        if ($status.http_status -in 401, 403) {
            throw 'The Web App rejected the token. Check the running Web App version and Windows account, then run the collector again.'
        }
        $ready = $status.data.telemetry -eq 'live' -and $status.data.character -eq 'spawned'
        if (-not $ready) { Start-Sleep -Milliseconds 500 }
    } until ($ready -or $wait.Elapsed.TotalSeconds -ge $WaitSeconds)

    if (-not $ready) {
        if ($status.http_status -eq 200 -and -not $status.error) {
            throw 'The Web App responded, but no live character data arrived. Verify telemetry is enabled and your character has spawned in LIVE.'
        }
        throw "Could not read the Web App status on 127.0.0.1 port $port. Make sure SC Telemetry Deck is running."
    }

    [void][IO.Directory]::CreateDirectory($OutputDirectory)
    $stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
    $outputPath = Join-Path $OutputDirectory "sc-pad-telemetry-$stamp.jsonl"
    $stream = [IO.File]::Open($outputPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
    $writer = [IO.StreamWriter]::new($stream, [Text.UTF8Encoding]::new($false))
    $writer.AutoFlush = $true

    if ($DurationSeconds -eq 0) {
        Write-Host 'Recording until stopped. Press Ctrl+C in this window when done.'
    } else {
        Write-Host "Recording for $DurationSeconds seconds."
    }
    Write-Host 'Walk, take the pilot seat, then cycle the landing gear in game.'
    Write-Host "Saving to $outputPath"
    $recording = [Diagnostics.Stopwatch]::StartNew()
    $durationMs = $DurationSeconds * 1000
    $sampleCount = 0
    $liveCount = 0
    while ($durationMs -eq 0 -or $recording.ElapsedMilliseconds -lt $durationMs) {
        $sampleStarted = $recording.ElapsedMilliseconds
        $sample = [ordered]@{
            captured_at_utc = [DateTime]::UtcNow.ToString('o')
            status = Get-DeckSample $client '/api/v1/status'
            vitals = Get-DeckSample $client '/api/v1/vitals'
            ship_status = Get-DeckSample $client '/api/v1/ship/status'
            ship_functions = Get-DeckSample $client '/api/v1/ship/functions'
        }
        $writer.WriteLine((ConvertTo-Json -InputObject $sample -Depth 32 -Compress))
        $sampleCount++
        if ($sample.status.data.telemetry -eq 'live') { $liveCount++ }

        $nextSample = $sampleStarted + 1000
        if ($durationMs -gt 0) { $nextSample = [Math]::Min($nextSample, $durationMs) }
        $sleepMs = $nextSample - $recording.ElapsedMilliseconds
        if ($sleepMs -gt 0) { Start-Sleep -Milliseconds $sleepMs }
    }

    Write-Host "Saved $sampleCount samples ($liveCount live) to $outputPath"
    if ($liveCount -eq 0) { throw 'No live samples were recorded. The file contains diagnostics.' }
} catch {
    Write-Host "Capture failed. $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    if ($null -ne $writer) { $writer.Dispose() }
    if ($null -ne $client) { $client.Dispose() }
}
