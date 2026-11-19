# ClipHeist engine runner for an always-on Windows PC.
# Started at boot by the "ClipHeist" scheduled task (see setup.ps1). It keeps two things alive:
#   1. the engine (node server/src/index.js) on http://localhost:8787
#   2. a Cloudflare quick tunnel to it, whose address it publishes to Cloudflare KV so
#      https://getclipheist.pages.dev always forwards /api to this PC.
# It also checks the tunnel every minute, updates yt-dlp daily and pulls new code every 6 hours.

$ErrorActionPreference = 'Continue'
$Root = 'C:\clipheist'
$App = Join-Path $Root 'app'
$Logs = Join-Path $Root 'logs'
$EnvFile = Join-Path $Root 'clipheist.env'
$NamespaceId = '1caa4e6424d545b0a18e8955be94942c'
$Port = 8787

New-Item -ItemType Directory -Force $Logs | Out-Null
$env:Path = (Join-Path $Root 'bin') + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

function Log($message) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $message"
  Add-Content -Path (Join-Path $Logs 'runner.log') -Value $line
}

function Trim-Log($name) {
  $file = Join-Path $Logs $name
  if ((Test-Path $file) -and (Get-Item $file).Length -gt 5MB) { Move-Item $file "$file.old" -Force }
}

function Start-Engine {
  Trim-Log 'engine.log'; Trim-Log 'engine.err.log'
  Log 'starting engine'
  Start-Process -FilePath 'node' -ArgumentList "--env-file=`"$EnvFile`"", 'server/src/index.js' -WorkingDirectory $App `
    -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $Logs 'engine.log') -RedirectStandardError (Join-Path $Logs 'engine.err.log')
}

function Test-Url($url) {
  try { return (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 15).StatusCode -eq 200 } catch { return $false }
}

function Start-Tunnel {
  $log = Join-Path $Logs 'tunnel.log'
  Remove-Item $log -ErrorAction SilentlyContinue
  Log 'starting tunnel'
  $process = Start-Process -FilePath 'cloudflared' -ArgumentList 'tunnel', '--no-autoupdate', '--url', "http://localhost:$Port" `
    -WindowStyle Hidden -PassThru -RedirectStandardError $log -RedirectStandardOutput (Join-Path $Logs 'tunnel.out.log')
  $url = $null
  for ($i = 0; $i -lt 90 -and -not $url; $i++) {
    Start-Sleep -Seconds 1
    if (Test-Path $log) {
      $match = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
      if ($match) { $url = $match.Matches[0].Value }
    }
  }
  if (-not $url) { Log 'tunnel gave no address; retrying'; Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue; return $null }
  for ($i = 0; $i -lt 30 -and -not (Test-Url "$url/healthz"); $i++) { Start-Sleep -Seconds 2 }
  & wrangler kv key put backend_origin $url --namespace-id $NamespaceId 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Log "could not publish $url to Cloudflare (is wrangler logged in?)" } else { Log "published $url" }
  return @{ Process = $process; Url = $url }
}

function Update-Code {
  Push-Location $App
  try {
    git fetch --quiet origin main 2>&1 | Out-Null
    $local = git rev-parse HEAD
    $remote = git rev-parse origin/main
    if ($local -ne $remote) {
      Log "updating code $($local.Substring(0, 7)) -> $($remote.Substring(0, 7))"
      git reset --hard --quiet origin/main
      npm ci --workspace server --omit=dev --no-audit --no-fund 2>&1 | Out-Null
      return $true
    }
  } catch { Log "code update failed: $_" } finally { Pop-Location }
  return $false
}

Log 'runner started'
Update-Code | Out-Null
& yt-dlp -U 2>&1 | Out-Null

$engine = Start-Engine
for ($i = 0; $i -lt 30 -and -not (Test-Url "http://localhost:$Port/healthz"); $i++) { Start-Sleep -Seconds 2 }
$tunnel = $null
$failures = 0
$lastYtdlp = Get-Date
$lastCode = Get-Date

while ($true) {
  if ($engine.HasExited) { Log "engine exited ($($engine.ExitCode)); restarting"; $engine = Start-Engine; Start-Sleep -Seconds 5 }

  if (-not $tunnel -or $tunnel.Process.HasExited) {
    $tunnel = Start-Tunnel
    $failures = 0
    if (-not $tunnel) { Start-Sleep -Seconds 30; continue }
  } elseif (Test-Url "$($tunnel.Url)/healthz") {
    $failures = 0
  } else {
    $failures++
    if ($failures -ge 3) {
      Log 'tunnel unreachable 3 times; restarting it'
      Stop-Process -Id $tunnel.Process.Id -Force -ErrorAction SilentlyContinue
      $tunnel = $null
      continue
    }
  }

  if (((Get-Date) - $lastYtdlp).TotalHours -ge 24) { & yt-dlp -U 2>&1 | Out-Null; $lastYtdlp = Get-Date; Log 'checked yt-dlp for updates' }
  if (((Get-Date) - $lastCode).TotalHours -ge 6) {
    $lastCode = Get-Date
    if (Update-Code) { Stop-Process -Id $engine.Id -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; $engine = Start-Engine }
  }

  Start-Sleep -Seconds 60
}
