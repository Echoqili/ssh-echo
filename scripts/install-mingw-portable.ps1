# ============================================================
# install-mingw-portable.ps1
# 便携式安装 MinGW-w64 + 切换 Rust 到 windows-gnu 工具链
# 避免 1.5GB 的 Visual Studio Build Tools
#
# 体积：
#   - MinGW-w64 runtime  : ~80MB 下载 / ~250MB 解压
#   - rust windows-gnu  : ~50MB（仅 target std）
#   - 总计               : ~130MB 下载 / ~300MB 解压
#
# 用法（普通 PowerShell，无需管理员）：
#   Set-ExecutionPolicy -Scope Process Bypass
#   .\install-mingw-portable.ps1
#
# 说明：
#   - 解压到 D:\mingw64（可改 -InstallDir）
#   - 仅当前用户生效，不污染系统 PATH
#   - 同时安装 rustup target x86_64-pc-windows-gnu
#   - 设置本项目的 .cargo/config.toml 使用 gnu 工具链
# ============================================================

[CmdletBinding()]
param(
  [string]$InstallDir = "D:\mingw64",
  [string]$TauriRoot = (Split-Path -Parent $PSScriptRoot),
  [string]$Mirror = "https://github.com/niXman/mingw-builds-binaries/releases/download/14.2.0-rt_v12-rev0/"
)

$ErrorActionPreference = "Stop"

function Write-Step($msg) {
  Write-Host ""
  Write-Host "▶ $msg" -ForegroundColor Cyan
}
function Write-OK($msg) { Write-Host "  ✓ $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  ⚠ $msg" -ForegroundColor Yellow }
function Write-Fail($msg) { Write-Host "  ✗ $msg" -ForegroundColor Red }

# ---------------- 检查已有 ----------------
$gccPath = Join-Path $InstallDir "bin\gcc.exe"
if (Test-Path $gccPath) {
  Write-OK "MinGW-w64 已存在：$InstallDir"
  $ver = & $gccPath --version | Select-Object -First 1
  Write-OK "版本：$ver"
} else {
  # ---------------- 下载 ----------------
  Write-Step "下载 MinGW-w64 (niXman/mingw-builds-binaries)"
  $url = "${Mirror}x86_64-14.2.0-release-posix-seh-ucrt-rt_v12-rev0.7z"
  $workDir = Join-Path $env:TEMP "mingw_install"
  New-Item -ItemType Directory -Force -Path $workDir | Out-Null
  $archive = Join-Path $workDir "mingw.7z"

  if (-not (Test-Path $archive)) {
    Write-Host "  URL: $url"
    Write-Host "  大小: ~80MB（首次下载）"
    try {
      $wc = New-Object System.Net.WebClient
      $wc.DownloadFile($url, $archive)
      Write-OK "下载完成"
    } catch {
      Write-Fail "下载失败：$($_.Exception.Message)"
      Write-Warn "可手动下载 7z 包到：$archive"
      Write-Warn "然后重新运行此脚本"
      exit 1
    }
  } else {
    Write-OK "已存在：$archive"
  }

  # ---------------- 解压 ----------------
  Write-Step "解压 MinGW-w64"
  # 优先使用 7zip，如果没有则用 PowerShell 5+ 内置的 Expand-Archive 不支持 7z
  $sevenZip = Get-Command "7z" -ErrorAction SilentlyContinue
  if ($sevenZip) {
    Write-Host "  使用系统 7z 解压..."
    & 7z x $archive "-o$InstallDir" -y | Out-Null
  } else {
    Write-Warn "未找到 7z 命令，下载便携版 7zr..."
    $sevenZipUrl = "https://www.7-zip.org/a/7zr.exe"
    $sevenZipExe = Join-Path $workDir "7zr.exe"
    if (-not (Test-Path $sevenZipExe)) {
      Invoke-WebRequest -Uri $sevenZipUrl -OutFile $sevenZipExe -UseBasicParsing
    }
    # 7zr 只能解压到当前目录，所以先解压到临时目录再移动
    $extractTmp = Join-Path $workDir "extracted"
    New-Item -ItemType Directory -Force -Path $extractTmp | Out-Null
    & $sevenZipExe x $archive "-o$extractTmp" -y | Out-Null
    # niXman 解压后会有一个子目录如 "mingw64"
    $subDir = Get-ChildItem $extractTmp -Directory | Select-Object -First 1
    if ($subDir) {
      New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
      Move-Item -Path "$($subDir.FullName)\*" -Destination $InstallDir -Force
    }
  }

  if (-not (Test-Path $gccPath)) {
    Write-Fail "解压失败，gcc.exe 不存在：$gccPath"
    exit 1
  }
  Write-OK "MinGW-w64 已安装：$InstallDir"
  $ver = & $gccPath --version | Select-Object -First 1
  Write-OK "版本：$ver"
}

# ---------------- 配置 PATH ----------------
Write-Step "配置 PATH（当前用户）"
$binDir = Join-Path $InstallDir "bin"
$currentPath = [Environment]::GetEnvironmentVariable("Path", "User")
if ($currentPath -notlike "*$binDir*") {
  [Environment]::SetEnvironmentVariable("Path", "$binDir;$currentPath", "User")
  $env:Path = "$binDir;$env:Path"
  Write-OK "已添加 $binDir 到用户 PATH（需重新打开终端生效）"
} else {
  Write-OK "PATH 已包含：$binDir"
}

# 验证 gcc 在当前会话可用
$g = Get-Command gcc -ErrorAction SilentlyContinue
if ($g) {
  Write-OK "gcc 在当前会话可用：$($g.Source)"
} else {
  Write-Warn "请重新打开 PowerShell 终端以使 PATH 生效"
}

# ---------------- 使用已手动安装的 GNU target（跳过 rustup 下载） ----------------
Write-Step "验证 rust target: x86_64-pc-windows-gnu"
$targetLib = "$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-msvc\lib\rustlib\x86_64-pc-windows-gnu\lib"
if (Test-Path $targetLib) {
  Write-OK "x86_64-pc-windows-gnu stdlib 已就绪（手动安装）"
} else {
  Write-Warn "GNU stdlib 未安装，尝试通过 rustup 下载..."
  & rustup target add x86_64-pc-windows-gnu
  if ($LASTEXITCODE -ne 0) {
    Write-Fail "安装失败，请手动下载："
    Write-Host "  Invoke-WebRequest -Uri 'https://static.rust-lang.org/dist/2026-04-16/rust-std-1.95.0-x86_64-pc-windows-gnu.tar.xz' -OutFile rust-std.tar.xz"
    Write-Host "  然后重新运行此脚本"
    exit 1
  }
  Write-OK "x86_64-pc-windows-gnu 已安装"
}

# ---------------- 配置项目使用 GNU 工具链 ----------------
Write-Step "配置项目使用 GNU 工具链"
$cargoConfigDir = Join-Path $TauriRoot "src-tauri\.cargo"
$cargoConfigFile = Join-Path $cargoConfigDir "config.toml"
New-Item -ItemType Directory -Force -Path $cargoConfigDir | Out-Null

$config = @"
# 由 install-mingw-portable.ps1 自动生成
# 使用 GNU 工具链（MinGW-w64），避免安装 Visual Studio Build Tools
[target.x86_64-pc-windows-gnu]
linker = "$LINKER_PATH"
ar = "$AR_PATH"

[build]
target = "x86_64-pc-windows-gnu"
"@
$config | Set-Content -Path $cargoConfigFile -Encoding UTF8
Write-OK "写入配置：$cargoConfigFile"
Get-Content $cargoConfigFile | ForEach-Object { Write-Host "    $_" -ForegroundColor Gray }

# ---------------- 提示后续步骤 ----------------
Write-Step "✅ 安装完成"
Write-Host ""
Write-Host "  接下来请：" -ForegroundColor Yellow
Write-Host "    1. 重新打开 PowerShell 终端（让 PATH 生效）"
Write-Host "    2. 运行: cd $TauriRoot"
Write-Host "    3. 运行: npx tauri build"
Write-Host ""
Write-Host "  MinGW-w64 大小: $([math]::Round((Get-ChildItem $InstallDir -Recurse | Measure-Object Length -Sum).Sum / 1MB, 1)) MB"
Write-Host "  vs VS Build Tools: ~1500 MB" -ForegroundColor Green
Write-Host ""
Write-Host "  💡 提示：首次编译会下载 rust-std-x86_64-pc-windows-gnu (~50MB)" -ForegroundColor Cyan
