# SSH Echo - Database seed script (Windows PowerShell)
# Usage: npm run db:seed      Start container + seed data
#        npm run db:reset     Reset data (keep container)
#        npm run db:stop      Stop and remove container
#        npm run db:logs      Tail MySQL logs

$ErrorActionPreference = "Stop"

$CONTAINER_NAME = "mysql-demo"
$MYSQL_PORT     = "3306"
$MYSQL_ROOT_PWD = "rootpass"
$MYSQL_DB       = "demo"
$MYSQL_IMAGE    = "mysql:8.0"

function Write-Step { param($msg) Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Ok   { param($msg) Write-Host " OK  $msg" -ForegroundColor Green }
function Write-Warn { param($msg) Write-Host " ??  $msg" -ForegroundColor Yellow }
function Write-Err  { param($msg) Write-Host " XX  $msg" -ForegroundColor Red }

# Check Docker
$dockerOk = $true
try { $null = docker --version } catch { $dockerOk = $false }
if (-not $dockerOk) {
  Write-Err "Docker not detected. Please install Docker Desktop."
  exit 1
}

$action = if ($args.Count -gt 0) { $args[0] } else { "up" }

# Helper: container exists?
function Container-Exists {
  return ($null -ne (docker ps -a --format '{{.Names}}' 2>$null | Select-String -Pattern "^$CONTAINER_NAME$"))
}
function Container-Running {
  return ($null -ne (docker ps --format '{{.Names}}' 2>$null | Select-String -Pattern "^$CONTAINER_NAME$"))
}

# === Sub-command: stop ===
if ($action -eq "stop") {
  Write-Step "Stopping container $CONTAINER_NAME ..."
  if (Container-Exists) {
    docker rm -f $CONTAINER_NAME | Out-Null
    Write-Ok "Stopped"
  } else {
    Write-Warn "Container does not exist"
  }
  exit 0
}

# === Sub-command: logs ===
if ($action -eq "logs") {
  if (Container-Exists) {
    docker logs -f $CONTAINER_NAME
  } else {
    Write-Err "Container $CONTAINER_NAME does not exist"
    exit 1
  }
  exit 0
}

# === Sub-command: reset ===
# 注意：MySQL 8 默认 caching_sha2_password，docker exec 里走 unix socket 时
# 会拒签密码。统一走 TCP + MYSQL_PWD 环境变量，避免交互。
if ($action -eq "reset") {
  if (Container-Running) {
    Write-Step "Resetting data ..."
    $sqlPath = Join-Path $PSScriptRoot "seed.sql"
    Get-Content $sqlPath -Raw | docker exec -i -e MYSQL_PWD=$MYSQL_ROOT_PWD $CONTAINER_NAME mysql -uroot --protocol=tcp -h 127.0.0.1
    if ($LASTEXITCODE -eq 0) {
      Write-Ok "Data reset"
    } else {
      Write-Err "Reset failed"
      exit 1
    }
  } else {
    Write-Err "Container not running. Run: npm run db:seed"
    exit 1
  }
  exit 0
}

# === Default: up (start + seed) ===
if (Container-Exists) {
  if (Container-Running) {
    Write-Ok "Container $CONTAINER_NAME already running"
  } else {
    Write-Step "Starting existing container $CONTAINER_NAME ..."
    docker start $CONTAINER_NAME | Out-Null
    Write-Ok "Started"
  }
} else {
  Write-Step "Creating and starting MySQL container ..."
  docker run -d --name $CONTAINER_NAME `
    -p "${MYSQL_PORT}:3306" `
    -e MYSQL_ROOT_PASSWORD=$MYSQL_ROOT_PWD `
    -e MYSQL_DATABASE=$MYSQL_DB `
    -v "${CONTAINER_NAME}-data:/var/lib/mysql" `
    $MYSQL_IMAGE | Out-Null
  Write-Ok "Container created"
}

# Wait for MySQL ready
Write-Step "Waiting for MySQL to be ready ..."
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  $out = docker exec -e MYSQL_PWD=$MYSQL_ROOT_PWD $CONTAINER_NAME mysqladmin ping -uroot --protocol=tcp -h 127.0.0.1 2>&1
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Write-Host "." -NoNewline
  Start-Sleep -Seconds 1
}
Write-Host ""

if (-not $ready) {
  Write-Err "MySQL startup timeout"
  Write-Host "Check logs: docker logs $CONTAINER_NAME"
  exit 1
}
Write-Ok "MySQL ready"

# Seed data
Write-Step "Seeding data ..."
$sqlPath = Join-Path $PSScriptRoot "seed.sql"
if (-not (Test-Path $sqlPath)) {
  Write-Err "seed.sql not found: $sqlPath"
  exit 1
}
Get-Content $sqlPath -Raw | docker exec -i -e MYSQL_PWD=$MYSQL_ROOT_PWD $CONTAINER_NAME mysql -uroot --protocol=tcp -h 127.0.0.1 2>&1 | Out-Null
if ($LASTEXITCODE -eq 0) {
  Write-Ok "Data seeded"
} else {
  Write-Err "Seed failed"
  exit 1
}

Write-Host ""
Write-Host "==============================" -ForegroundColor Green
Write-Host " MySQL demo ready" -ForegroundColor Green
Write-Host "==============================" -ForegroundColor Green
Write-Host ""
Write-Host " Connection info:"
Write-Host "   Host:     127.0.0.1"
Write-Host "   Port:     $MYSQL_PORT"
Write-Host "   User:     root"
Write-Host "   Password: $MYSQL_ROOT_PWD"
Write-Host "   Database: $MYSQL_DB"
Write-Host ""
Write-Host " Next steps:"
Write-Host "   npm run db:reset   Reset data"
Write-Host "   npm run db:stop    Stop container"
Write-Host "   npm run db:logs    Tail logs"
Write-Host ""
