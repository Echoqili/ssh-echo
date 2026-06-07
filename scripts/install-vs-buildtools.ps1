# ============================================================
# install-vs-buildtools.ps1
# Automated silent installation of VS Build Tools 2022 (MSVC linker + Windows SDK)
# Usage (requires administrator PowerShell):
#   Set-ExecutionPolicy -Scope Process Bypass
#   .\install-vs-buildtools.ps1
# Estimated: download ~1.5GB, install 5-15 minutes
# ============================================================

#Requires -RunAsAdministrator
[CmdletBinding()]
param(
  [string]$InstallPath = "${env:ProgramFiles}\Microsoft Visual Studio\2022\BuildTools",
  [string]$LogPath = "$env:TEMP\vs_buildtools_install.log",
  [string]$WorkPath = "$env:TEMP\vs_buildtools_installer",
  [switch]$NoRestart
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "Continue"

function Write-Step($msg) {
  Write-Host ""
  Write-Host ">> $msg" -ForegroundColor Cyan
}
function Write-OK($msg) { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  [WARN] $msg" -ForegroundColor Yellow }
function Write-Fail($msg) { Write-Host "  [FAIL] $msg" -ForegroundColor Red }

# ---------------- Check admin privileges ----------------
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Fail "Please run as Administrator in PowerShell"
  Write-Host "  Current user: $env:USERNAME"
  exit 1
}
Write-OK "Administrator: $env:USERNAME"

# ---------------- Check if already installed ----------------
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path $vswhere) {
  $existing = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
  if ($existing) {
    Write-OK "VS Build Tools already installed: $existing"
    $ans = Read-Host "  Already installed. Reinstall? [y/N]"
    if ($ans -notin @("y","Y","yes","YES")) { exit 0 }
  }
}

# ---------------- Prepare directory ----------------
Write-Step "Preparing directory: $WorkPath"
New-Item -ItemType Directory -Force -Path $WorkPath | Out-Null

# ---------------- Download bootstrapper ----------------
Write-Step "Downloading VS Build Tools bootstrapper (~3MB)"
$bootstrapUrl = "https://aka.ms/vs/17/release/vs_BuildTools.exe"
$bootstrap = Join-Path $WorkPath "vs_BuildTools.exe"
if (-not (Test-Path $bootstrap)) {
  try {
    Invoke-WebRequest -Uri $bootstrapUrl -OutFile $bootstrap -UseBasicParsing
    Write-OK "Downloaded: $bootstrap"
  } catch {
    Write-Fail "Download failed: $($_.Exception.Message)"
    Write-Warn "Download manually and place at: $bootstrap"
    Write-Warn "URL: $bootstrapUrl"
    exit 1
  }
} else {
  Write-OK "Already exists: $bootstrap"
}

# ---------------- Silent install ----------------
Write-Step "Starting silent install (5-15 minutes, please wait)"
Write-Host "  Install path: $InstallPath"
Write-Host "  Log file: $LogPath"
Write-Host "  Workload: Desktop development with C++ (MSVC v143 + Win 11 SDK)" -ForegroundColor Gray
Write-Host ""

# Components:
#   --quiet: No UI
#   --wait: Wait for completion
#   --norestart: Don't auto-reboot
#   --nocache: Don't cache packages
$vsArgs = @(
  $bootstrap
  "--quiet", "--wait", "--norestart", "--nocache"
  "--installPath", "$InstallPath"
  "--add", "Microsoft.VisualStudio.Workload.VCTools"
  "--add", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64"
  "--add", "Microsoft.VisualStudio.Component.Windows11SDK.22621"
  "--log", "$LogPath"
)

Write-Host "  Starting installer (do not close this window)..."
Write-Host "  Command: $($vsArgs[0]) $($vsArgs[1..($vsArgs.Count-1)] -join ' ')"
$proc = Start-Process -FilePath $vsArgs[0] -ArgumentList $vsArgs[1..($vsArgs.Count-1)] -Wait -PassThru -NoNewWindow
$code = $proc.ExitCode

if ($code -eq 0 -or $code -eq 3010) {
  Write-OK "Installation complete (exit=$code, 3010=reboot required)"
} else {
  Write-Fail "Installation failed (exit=$code), check log: $LogPath"
  exit $code
}

# ---------------- Verify installation ----------------
Write-Step "Verifying installation"
if (Test-Path $vswhere) {
  $install = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
  if ($install) {
    Write-OK "VS Build Tools path: $install"
  }
}

# Find link.exe
$linkExe = Get-ChildItem -Path "$InstallPath\VC\Tools\MSVC" -Recurse -Filter "link.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($linkExe) {
  Write-OK "MSVC linker: $($linkExe.FullName)"
} else {
  Write-Warn "link.exe not found, check installation log"
}

# Windows SDK
$sdkLib = "${env:ProgramFiles(x86)}\Windows Kits\10\Lib"
if (Test-Path $sdkLib) {
  $sdkVer = Get-ChildItem $sdkLib -ErrorAction SilentlyContinue | Select-Object -Last 1
  if ($sdkVer) {
    Write-OK "Windows SDK: $($sdkVer.Name)"
  }
} else {
  Write-Warn "Windows SDK not found"
}

# ---------------- Done ----------------
Write-Step "Done"
Write-Host "  You can now build: cd d:\pyworkplace\ssh-echo; cargo build" -ForegroundColor Green

if (-not $NoRestart -and $code -eq 3010) {
  $ans = Read-Host "  Reboot now? [y/N]"
  if ($ans -in @("y","Y","yes","YES")) {
    Write-Host "  Rebooting..." -ForegroundColor Yellow
    Restart-Computer -Force
  }
}