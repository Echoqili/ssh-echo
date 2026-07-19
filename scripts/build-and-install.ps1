#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Build and locally install SSH ECHO from source.

.DESCRIPTION
    1. Reads the desired version from VERSION or an optional argument.
    2. Syncs the version across all project files via scripts/sync_version.py.
    3. Runs the Tauri release build.
    4. Finds the generated installer (MSI on Windows).
    5. Launches the installer so the new version can be installed locally.

.PARAMETER Version
    Version number in x.y.z format. If omitted, the current VERSION file is used.

.PARAMETER SkipTests
    Skip running unit and E2E tests before building.

.PARAMETER Clean
    Remove previous release build artifacts before building.

.PARAMETER NoInstall
    Build only; do not launch the installer.

.EXAMPLE
    .\scripts\build-and-install.ps1

.EXAMPLE
    .\scripts\build-and-install.ps1 -Version 1.2.0

.EXAMPLE
    .\scripts\build-and-install.ps1 -Clean -SkipTests
#>
param(
    [Parameter()]
    [string]$Version,

    [switch]$SkipTests,

    [switch]$Clean,

    [switch]$NoInstall
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Write-Step($msg) {
    Write-Host "`n==> $msg" -ForegroundColor Cyan
}

function Invoke-CommandLine($cmd, $argsArray, $cwd = $root) {
    Write-Host "  $cmd $argsArray"
    $proc = Start-Process -FilePath $cmd -ArgumentList $argsArray -WorkingDirectory $cwd -NoNewWindow -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
        throw "Command failed with exit code $($proc.ExitCode): $cmd $argsArray"
    }
}

# ---------------------------------------------------------------------------
# 1. Resolve version
# ---------------------------------------------------------------------------
$versionFile = Join-Path $root "VERSION"
if (-not $Version) {
    if (-not (Test-Path $versionFile)) {
        throw "VERSION file not found. Provide a version with -Version."
    }
    $Version = (Get-Content $versionFile -Raw).Trim()
}

if ($Version -notmatch '^\d+\.\d+\.\d+$') {
    throw "Invalid version format: '$Version' (expected x.y.z)"
}

Write-Step "Building SSH ECHO v$Version"

# ---------------------------------------------------------------------------
# 2. Optional clean
# ---------------------------------------------------------------------------
if ($Clean) {
    Write-Step "Cleaning previous release build artifacts"
    $releaseDir = Join-Path $root "src-tauri" "target" "release"
    if (Test-Path $releaseDir) {
        Remove-Item -Recurse -Force $releaseDir
        Write-Host "  Removed $releaseDir"
    }
    $distDir = Join-Path $root "dist"
    if (Test-Path $distDir) {
        Remove-Item -Recurse -Force $distDir
        Write-Host "  Removed $distDir"
    }
}

# ---------------------------------------------------------------------------
# 3. Optional tests
# ---------------------------------------------------------------------------
if (-not $SkipTests) {
    Write-Step "Running tests"
    Invoke-CommandLine "npm" @("run", "test:unit")
    Invoke-CommandLine "npx" @("playwright", "test")
}
else {
    Write-Host "  Skipping tests (-SkipTests)"
}

# ---------------------------------------------------------------------------
# 4. Sync version
# ---------------------------------------------------------------------------
Write-Step "Syncing version to $Version"
Invoke-CommandLine "python" @("scripts/sync_version.py", $Version, "--no-commit", "--no-tag")

# ---------------------------------------------------------------------------
# 5. Tauri build
# ---------------------------------------------------------------------------
Write-Step "Building Tauri release bundle"
Invoke-CommandLine "npm" @("run", "tauri:build")

# ---------------------------------------------------------------------------
# 6. Locate installer
# ---------------------------------------------------------------------------
$bundleDir = Join-Path $root "src-tauri" "target" "release" "bundle"
if (-not (Test-Path $bundleDir)) {
    throw "Bundle directory not found: $bundleDir"
}

$installer = $null
$platform = $null

if ($IsWindows -or ($env:OS -eq "Windows_NT")) {
    $platform = "windows"
    $msiDir = Join-Path $bundleDir "msi"
    if (Test-Path $msiDir) {
        $installer = Get-ChildItem -Path $msiDir -Filter "*.msi" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    }
}
elseif ($IsMacOS) {
    $platform = "macos"
    $dmgDir = Join-Path $bundleDir "dmg"
    if (Test-Path $dmgDir) {
        $installer = Get-ChildItem -Path $dmgDir -Filter "*.dmg" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    }
}
else {
    $platform = "linux"
    $appImageDir = Join-Path $bundleDir "appimage"
    $debDir = Join-Path $bundleDir "deb"
    if (Test-Path $appImageDir) {
        $installer = Get-ChildItem -Path $appImageDir -Filter "*.AppImage" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    }
    if (-not $installer -and (Test-Path $debDir)) {
        $installer = Get-ChildItem -Path $debDir -Filter "*.deb" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    }
}

if (-not $installer) {
    throw "No installer found in $bundleDir"
}

Write-Step "Installer generated"
Write-Host "  $($installer.FullName)" -ForegroundColor Green

# ---------------------------------------------------------------------------
# 7. Launch installer
# ---------------------------------------------------------------------------
if ($NoInstall) {
    Write-Host "`n  Build complete. Install manually with: $($installer.FullName)"
    return
}

Write-Step "Launching installer"
try {
    if ($platform -eq "windows") {
        # Use cmd /c so spaces in the MSI path are handled correctly by msiexec.
        Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "msiexec /i `"$($installer.FullName)`" /passive /norestart" -Wait
    }
    elseif ($platform -eq "macos") {
        Start-Process -FilePath "open" -ArgumentList "`"$($installer.FullName)`"" -Wait
    }
    else {
        # Linux: AppImage can be executed directly; .deb requires apt
        if ($installer.Extension -eq ".AppImage") {
            Start-Process -FilePath $installer.FullName -Wait
        }
        else {
            Write-Host "  Linux .deb installer located at: $($installer.FullName)"
            Write-Host "  Install with: sudo dpkg -i $($installer.FullName)"
        }
    }
}
catch {
    Write-Warning "Failed to launch installer automatically: $_"
    Write-Host "  Install manually with: $($installer.FullName)"
}

Write-Step "Done"