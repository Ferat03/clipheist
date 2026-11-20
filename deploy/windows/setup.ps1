# ClipHeist: one-time setup of an always-on Windows PC as the clip engine.
# Run from an Administrator PowerShell, in the folder that holds this file and clipheist.env:
#   powershell -ExecutionPolicy Bypass -File .\setup.ps1
# Safe to run again; it updates what is already there.

#Requires -RunAsAdministrator
# Continue, not Stop: Windows PowerShell turns any text a tool prints to stderr (like an
# "update available" notice) into a fatal error under Stop. Each step checks its own result instead.
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$Root = 'C:\clipheist'
$App = Join-Path $Root 'app'
$Bin = Join-Path $Root 'bin'
$Repo = 'Ferat03/clipheist'

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Refresh-Path { $env:Path = "$Bin;" + [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function Have($command) { [bool](Get-Command $command -ErrorAction SilentlyContinue) }

New-Item -ItemType Directory -Force $Root, $Bin, (Join-Path $Root 'logs'), (Join-Path $Root 'data') | Out-Null

$envSource = Join-Path $PSScriptRoot 'clipheist.env'
if (-not (Test-Path $envSource) -and -not (Test-Path (Join-Path $Root 'clipheist.env'))) {
  throw "clipheist.env was not found next to setup.ps1. Copy it from the Mac into this folder and run again."
}

Step 'Installing Node.js, Git and GitHub CLI'
foreach ($package in @(@('node', 'OpenJS.NodeJS.LTS'), @('git', 'Git.Git'), @('gh', 'GitHub.cli'))) {
  Refresh-Path
  if (-not (Have $package[0])) {
    winget install --id $package[1] -e --silent --accept-source-agreements --accept-package-agreements | Out-Host
  }
}
Refresh-Path
foreach ($command in 'node', 'git', 'gh') { if (-not (Have $command)) { throw "$command did not install. Install it manually, then run this again." } }

Step 'Downloading yt-dlp, ffmpeg, Deno and cloudflared'
$temp = Join-Path $env:TEMP 'clipheist-setup'
New-Item -ItemType Directory -Force $temp | Out-Null
Invoke-WebRequest 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile (Join-Path $Bin 'yt-dlp.exe')
Invoke-WebRequest 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile (Join-Path $Bin 'cloudflared.exe')
if (-not (Test-Path (Join-Path $Bin 'deno.exe'))) {
  Invoke-WebRequest 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' -OutFile (Join-Path $temp 'deno.zip')
  Expand-Archive (Join-Path $temp 'deno.zip') -DestinationPath $Bin -Force
}
if (-not (Test-Path (Join-Path $Bin 'ffmpeg.exe'))) {
  Invoke-WebRequest 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip' -OutFile (Join-Path $temp 'ffmpeg.zip')
  Expand-Archive (Join-Path $temp 'ffmpeg.zip') -DestinationPath $temp -Force
  Get-ChildItem $temp -Recurse -Include 'ffmpeg.exe', 'ffprobe.exe' | Copy-Item -Destination $Bin -Force
}
Refresh-Path
foreach ($command in 'yt-dlp', 'ffmpeg', 'deno', 'cloudflared') { if (-not (Have $command)) { throw "$command is missing from $Bin." } }

Step 'Getting the ClipHeist code from GitHub'
gh auth status 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Host 'A browser window will open: sign in to GitHub and approve.' -ForegroundColor Yellow
  gh auth login --hostname github.com --git-protocol https --web
  gh auth setup-git
}
if (Test-Path (Join-Path $App '.git')) {
  git -C $App fetch --quiet origin main
  git -C $App reset --hard --quiet origin/main
} else {
  gh repo clone $Repo $App
}
if (-not (Test-Path (Join-Path $App 'server\src\index.js'))) { throw 'Could not download the ClipHeist code from GitHub.' }

Step 'Installing the engine'
Push-Location $App
npm ci --workspace server --omit=dev --no-audit --no-fund 2>&1 | Out-Host
$installed = $LASTEXITCODE -eq 0
Pop-Location
if (-not $installed) { throw 'Installing the engine failed (npm ci). Check the messages above.' }

Step 'Saving the settings file'
if (Test-Path $envSource) { Copy-Item $envSource (Join-Path $Root 'clipheist.env') -Force }
$envFile = Join-Path $Root 'clipheist.env'
icacls $envFile /inheritance:r /grant:r "${env:USERNAME}:F" 'SYSTEM:F' 'Administrators:F' | Out-Null

Step 'Connecting to Cloudflare (to publish the tunnel address)'
$env:WRANGLER_SEND_METRICS = 'false'
if (-not (Have 'wrangler')) { npm install --global wrangler@3 --no-audit --no-fund 2>&1 | Out-Host; Refresh-Path }
if (-not (Have 'wrangler')) { throw 'Could not install wrangler (Cloudflare CLI).' }
$who = (& wrangler whoami 2>&1 | Out-String)
if ($who -notmatch 'You are logged in') {
  Write-Host 'A browser window will open: sign in to Cloudflare and click Allow.' -ForegroundColor Yellow
  & wrangler login 2>&1 | Out-Host
  $who = (& wrangler whoami 2>&1 | Out-String)
  if ($who -notmatch 'You are logged in') { throw 'Cloudflare login did not finish. Run this script again.' }
}
Write-Host 'Cloudflare connected.'

Step 'Keeping the PC awake on power (lid can be closed)'
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
powercfg /setactive SCHEME_CURRENT

Step 'Starting ClipHeist at every boot'
$runner = Join-Path $Root 'run.ps1'
Copy-Item (Join-Path $App 'deploy\windows\run.ps1') $runner -Force
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runner`""
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Unregister-ScheduledTask -TaskName 'ClipHeist' -Confirm:$false -ErrorAction SilentlyContinue
Write-Host 'Windows will ask for YOUR Windows password so ClipHeist can start at boot, before anyone logs in.' -ForegroundColor Yellow
Write-Host '(If you sign in with a Microsoft account, use that account password, not your PIN. Press Cancel to start it at login instead.)' -ForegroundColor Yellow
$credential = $null
try { $credential = Get-Credential -UserName "$env:USERDOMAIN\$env:USERNAME" -Message 'Your Windows password (to run ClipHeist at boot)' } catch {}
$registered = $false
if ($credential) {
  try {
    $trigger = New-ScheduledTaskTrigger -AtStartup
    Register-ScheduledTask -TaskName 'ClipHeist' -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest `
      -User $credential.UserName -Password $credential.GetNetworkCredential().Password | Out-Null
    $registered = $true
    Write-Host 'ClipHeist will start at boot.'
  } catch { Write-Host "That password did not work ($($_.Exception.Message)). Falling back to start at login." -ForegroundColor Yellow }
}
if (-not $registered) {
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  Register-ScheduledTask -TaskName 'ClipHeist' -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest | Out-Null
  Write-Host 'ClipHeist will start when you log in to Windows.'
}

Step 'Starting ClipHeist now'
Get-Process node, cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName 'ClipHeist'
$ok = $false
for ($i = 0; $i -lt 40 -and -not $ok; $i++) {
  Start-Sleep -Seconds 5
  try { $ok = (Invoke-WebRequest 'https://getclipheist.pages.dev/api/health' -UseBasicParsing -TimeoutSec 10).Content -match '"ok":true' } catch {}
  if (Select-String -Path (Join-Path $Root 'logs\runner.log') -Pattern 'published' -Quiet -ErrorAction SilentlyContinue) {
    try { $ok = (Invoke-WebRequest 'https://getclipheist.pages.dev/api/health' -UseBasicParsing -TimeoutSec 10).Content -match '"ok":true' } catch {}
  }
}

Write-Host ''
if ($ok -and (Select-String -Path (Join-Path $Root 'logs\runner.log') -Pattern 'published' -Quiet)) {
  Write-Host 'DONE. https://getclipheist.pages.dev is now served by this PC.' -ForegroundColor Green
} else {
  Write-Host 'Setup finished, but the site is not answering from this PC yet. Check C:\clipheist\logs\runner.log' -ForegroundColor Yellow
}
Write-Host @'

Last step, by hand (protects the battery when plugged in 24/7):
  Open "MyDell" or "Dell Power Manager" > Battery > choose "Primarily AC use".
  (Or in the BIOS: F2 at boot > Battery Configuration > Primarily AC use.)
Keep the laptop on a hard surface with the vents free.
'@
