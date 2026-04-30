param(
  [switch] $SkipYtDlp
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$VendorBin = Join-Path $Root "vendor\bin"
New-Item -ItemType Directory -Force -Path $VendorBin | Out-Null

Write-Host "Checking FFmpeg / FFprobe..."
$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
$ffprobe = Get-Command ffprobe -ErrorAction SilentlyContinue

if (-not $ffmpeg -or -not $ffprobe) {
  Write-Host "FFmpeg or FFprobe was not found in PATH."
  Write-Host "Recommended Windows install command:"
  Write-Host "  winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements"
} else {
  Write-Host "Found ffmpeg: $($ffmpeg.Source)"
  Write-Host "Found ffprobe: $($ffprobe.Source)"
}

if (-not $SkipYtDlp) {
  Write-Host "Installing/updating yt-dlp through Python..."
  python -m pip install -U yt-dlp
}

Write-Host ""
Write-Host "Vendor directory is ready:"
Write-Host "  $VendorBin"
Write-Host ""
Write-Host "The app can use binaries from PATH, environment variables, or vendor/bin when files are provided locally."
