# EchoLine Web — One-Click Local Deploy & Start Script (Windows PowerShell)
# Usage:
#   .\scripts\start.ps1
#   .\scripts\start.ps1 -Port 8080
#   .\scripts\start.ps1 -Rebuild
#   .\scripts\start.ps1 -NoOpen

param(
    [int]$Port = 3000,
    [string]$HostName = "127.0.0.1",
    [switch]$Rebuild,
    [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $RootDir

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is not installed. Please install Node.js 24+ (24 LTS recommended) from https://nodejs.org/"
    exit 1
}

$NodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($NodeMajor -lt 24) {
    Write-Error "Node.js 24+ (24 LTS recommended) is required (found $(node -v)). Please upgrade Node.js."
    exit 1
}

$CacheDir = Join-Path $RootDir ".cache"
$SpeakCacheDir = Join-Path $CacheDir "speak-cache"
New-Item -ItemType Directory -Force -Path $SpeakCacheDir | Out-Null

if (-not $env:TRANSLATE_CACHE_FILE) {
    $env:TRANSLATE_CACHE_FILE = Join-Path $CacheDir "translate-cache.json"
}
if (-not $env:SPEAK_CACHE_DIR) {
    $env:SPEAK_CACHE_DIR = $SpeakCacheDir
}

if (-not (Test-Path (Join-Path $RootDir "node_modules"))) {
    Write-Host "==> Installing dependencies..."
    if (Test-Path (Join-Path $RootDir "package-lock.json")) {
        npm ci
    } else {
        npm install
    }
}

if ($Rebuild -or -not (Test-Path (Join-Path $RootDir ".next\BUILD_ID"))) {
    Write-Host "==> Building EchoLine Web..."
    npm run build
}

$Url = "http://${HostName}:${Port}"
Write-Host ""
Write-Host "=================================================="
Write-Host "  EchoLine Web is starting at: $Url"
Write-Host "  Press Ctrl+C to stop."
Write-Host "=================================================="
Write-Host ""

if (-not $NoOpen) {
    Start-Job -ScriptBlock {
        param($u)
        Start-Sleep -Seconds 2
        Start-Process $u
    } -ArgumentList $Url | Out-Null
}

npx next start -H $HostName -p $Port
