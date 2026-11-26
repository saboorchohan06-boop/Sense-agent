# tools/s8_setup.ps1 - S8: get the PC test bench ready (run it from D:\dev\SenseAgent)
#   powershell -ExecutionPolicy Bypass -File tools\s8_setup.ps1
#   powershell -ExecutionPolicy Bypass -File tools\s8_setup.ps1 -ModelPath "D:\dev\models\Qwen3-1.7B-Q4_K_M.gguf"
# What it does:
#   1. checks Node.js (20.16 or newer) and installs tsx (runs the TypeScript bench files)
#   2. downloads llama.cpp for Windows (CPU build) into D:\dev\llama, only the first time
#   3. finds the SAME model file the phone uses and prints its SHA-256 (and compares it with the
#      phone's copy if the phone is on USB)
#   4. starts llama-server in its own small window (leave that window open while the bench runs)
#   5. runs the type check and all unit tests
# ASCII only on purpose: Windows PowerShell 5.1 misreads other characters in script files.
param(
  [string]$ModelPath = "",
  [string]$LlamaDir = "D:\dev\llama",
  [int]$Port = 8080,
  [int]$Threads = 4
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # downloads are much faster without the progress bar
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Set-Location (Join-Path $PSScriptRoot "..")
Write-Host "== S8 setup in $(Get-Location) =="

# 1. Node.js and tsx
$nodeVersion = [version]((node --version).Trim().TrimStart("v"))
if ($nodeVersion -lt [version]"20.16.0") { throw "Node $nodeVersion is too old. The bench needs Node 20.16 or newer." }
Write-Host "Node $nodeVersion OK"
if (-not (Test-Path "node_modules\tsx")) {
  Write-Host "Installing tsx (dev tool, not part of the app)..."
  npm install --save-dev tsx
}

# 2. llama.cpp for Windows
$server = Get-ChildItem -Path $LlamaDir -Recurse -Filter "llama-server.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $server) {
  New-Item -ItemType Directory -Force -Path $LlamaDir | Out-Null
  Write-Host "Downloading llama.cpp (Windows CPU build) from GitHub..."
  # The "latest" release can be a version without Windows files; the builds are named bNNNNN.
  # So look through the newest 30 releases and take the first one that has the Windows CPU zip.
  $releases = Invoke-RestMethod -Uri "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=30" -Headers @{ "User-Agent" = "SenseAgent-S8" }
  $asset = $null
  $tag = ""
  foreach ($r in $releases) {
    $a = $r.assets | Where-Object { $_.name -match "bin-win-cpu-x64\.zip$" } | Select-Object -First 1
    if ($a) { $asset = $a; $tag = $r.tag_name; break }
  }
  if (-not $asset) { throw "No Windows CPU build found in the newest 30 releases. Download llama-bNNNNN-bin-win-cpu-x64.zip from https://github.com/ggml-org/llama.cpp/releases and unzip it into $LlamaDir" }
  Write-Host "Found $($asset.name) ($([math]::Round($asset.size / 1MB)) MB) in release $tag"
  $zip = Join-Path $env:TEMP $asset.name
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $LlamaDir -Force
  $server = Get-ChildItem -Path $LlamaDir -Recurse -Filter "llama-server.exe" | Select-Object -First 1
  Write-Host "llama.cpp $tag installed in $LlamaDir"
}
Write-Host "llama-server: $($server.FullName)"

# 3. The model file (the same one that was copied to the phone)
if (-not $ModelPath) {
  $found = Get-ChildItem -Path "D:\dev" -Recurse -Filter "Qwen3-1.7B-Q4_K_M.gguf" -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $found) { throw "Qwen3-1.7B-Q4_K_M.gguf not found under D:\dev. Run again with -ModelPath ""X:\path\Qwen3-1.7B-Q4_K_M.gguf""" }
  $ModelPath = $found.FullName
}
$sizeMb = [math]::Round((Get-Item $ModelPath).Length / 1MB)
$hash = (Get-FileHash $ModelPath -Algorithm SHA256).Hash.ToLower()
Write-Host "Model: $ModelPath ($sizeMb MB)"
Write-Host "SHA-256 on the PC:    $hash"
$ErrorActionPreference = "Continue"
$phoneHash = ""
if (Get-Command adb -ErrorAction SilentlyContinue) {
  $out = & adb shell run-as com.senseagent sha256sum files/models/Qwen3-1.7B-Q4_K_M.gguf 2>&1
  if ($LASTEXITCODE -eq 0 -and "$out" -match "^[0-9a-f]{64}") { $phoneHash = ("$out" -split "\s+")[0] }
}
$ErrorActionPreference = "Stop"
if ($phoneHash) {
  Write-Host "SHA-256 on the phone: $phoneHash"
  if ($phoneHash -eq $hash) { Write-Host "SAME model file on the PC and the phone: OK" }
  else { Write-Host "WARNING: the PC and the phone have DIFFERENT model files. Use the file that was copied to the phone." -ForegroundColor Yellow }
} else {
  Write-Host "Phone not on USB (or no run-as): model files not compared. Optional; the fidelity check still compares answers."
}

# 4. Start llama-server (same settings as the app: n_ctx 1024, 4 threads, the model's own chat template)
$running = $false
try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2; if ($h.status -eq "ok") { $running = $true } } catch { }
if (-not $running) {
  $serverArgs = "-m `"$ModelPath`" -c 1024 -t $Threads -np 1 --jinja --host 127.0.0.1 --port $Port"
  Start-Process -FilePath $server.FullName -ArgumentList $serverArgs -WindowStyle Minimized
  Write-Host "Starting llama-server (a small window opened; leave it open)..."
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 2
    try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2; if ($h.status -eq "ok") { $running = $true; break } } catch { }
  }
  if (-not $running) { throw "llama-server did not start in 3 minutes. Open its window and read the error." }
}
Write-Host "llama-server is answering at http://127.0.0.1:$Port"

# 5. Type check and unit tests
Write-Host "== npx tsc =="
npx tsc
if ($LASTEXITCODE -ne 0) { throw "tsc found errors. Send the output to Claude." }
Write-Host "== npx jest =="
npx jest
if ($LASTEXITCODE -ne 0) { throw "Some tests failed. Send the output to Claude." }

# The phone's Module 2 result files (for the item-by-item fidelity check)
$searchDirs = @(Get-ChildItem -Path . -Directory | Where-Object { $_.Name -notin @("node_modules", "android", "ios", ".git", "bench") })
if (Test-Path "D:\dev\SenseAgent_private") { $searchDirs += Get-Item "D:\dev\SenseAgent_private" }
$phoneFiles = @(Get-ChildItem -Path . -Filter "qwen3-1.7b_B*.json" -ErrorAction SilentlyContinue)
foreach ($d in $searchDirs) { $phoneFiles += @(Get-ChildItem -Path $d.FullName -Recurse -Filter "qwen3-1.7b_B*.json" -ErrorAction SilentlyContinue) }
$phoneFiles = @($phoneFiles | Sort-Object LastWriteTime -Descending)
if ($phoneFiles.Count -gt 0) {
  Write-Host "Phone result files found (newest first; use the B3 run of 7-8 Nov):"
  $phoneFiles | Select-Object -First 5 | ForEach-Object { Write-Host "  $($_.FullName)  $($_.LastWriteTime)" }
} else {
  Write-Host "No phone result file (qwen3-1.7b_B*.json) found in the project. The fidelity check still runs without it."
}
Write-Host "== Setup done. Next: the fidelity check, then the bench (see bench\README.md) =="
