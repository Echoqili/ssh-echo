param(
  [ValidateRange(30,86400)][int]$DurationSeconds = 1800,
  [ValidateSet('/tmp','/dev/shm')][string]$RemoteRoot = '/tmp',
  [string]$BinaryPath
)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $BinaryPath) {
  $candidate = Get-ChildItem -LiteralPath (Join-Path $projectRoot 'src-tauri/target/debug/deps') -Filter 'ssh_live-*.exe' |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $candidate) { throw 'Build the ssh_live test executable first.' }
  $BinaryPath = $candidate.FullName
}
$binary = (Resolve-Path $(if ([IO.Path]::IsPathRooted($BinaryPath)) { $BinaryPath } else { Join-Path $projectRoot $BinaryPath })).Path
$fixture = Get-Content (Join-Path $PSScriptRoot 'test-ssh.mjs') -Raw
foreach ($field in @(@('SSH_TEST_HOST','HOST'), @('SSH_TEST_USER','USER'), @('SSH_TEST_PASSWORD','PASSWORD'))) {
  if (-not [Environment]::GetEnvironmentVariable($field[0])) {
    $pattern = 'const ' + $field[1] + ' = process.argv\[\d+\] \|\| "([^"]+)"'
    $value = [regex]::Match($fixture, $pattern).Groups[1].Value
    if (-not $value) { throw ('Configure ' + $field[0]) }
    [Environment]::SetEnvironmentVariable($field[0], $value)
  }
}
$env:SSH_TEST_REMOTE_DIR = $RemoteRoot
$env:SSH_TEST_SOAK_SECS = [string]$DurationSeconds
$env:SSH_TEST_IDLE_SECS = '12'
Remove-Item Env:SSH_TEST_AUTH_ONLY -ErrorAction SilentlyContinue
$outputDirectory = Join-Path $projectRoot ('.dbg/stability-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $outputDirectory | Out-Null
$stdout = Join-Path $outputDirectory 'stdout.log'
$stderr = Join-Path $outputDirectory 'stderr.log'
$samples = Join-Path $outputDirectory 'process.jsonl'
Write-Output ('Evidence: ' + $outputDirectory)
$child = Start-Process -FilePath $binary -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
# Retain the native handle so Windows PowerShell can read ExitCode after Refresh.
$null = $child.Handle
$started = [DateTime]::UtcNow
$reportAt = $started
try {
  while (-not $child.HasExited) {
    $child.Refresh()
    if ($child.HasExited) { break }
    [pscustomobject]@{
      time = [DateTime]::UtcNow.ToString('o'); pid = $child.Id
      workingSetBytes = $child.WorkingSet64; privateBytes = $child.PrivateMemorySize64
      handles = $child.HandleCount; threads = $child.Threads.Count
      cpuSeconds = $child.TotalProcessorTime.TotalSeconds
    } | ConvertTo-Json -Compress | Add-Content -LiteralPath $samples -Encoding utf8
    if ([DateTime]::UtcNow -ge $reportAt) {
      Get-Content -LiteralPath $stdout -Tail 3
      $reportAt = [DateTime]::UtcNow.AddSeconds(60)
    }
    if (([DateTime]::UtcNow - $started).TotalSeconds -gt $DurationSeconds + 300) { throw 'Test exceeded its own cleanup deadline.' }
    Start-Sleep -Seconds 10
  }
  $child.WaitForExit()
  Get-Content -LiteralPath $stdout
  Get-Content -LiteralPath $stderr
  if ($child.ExitCode -ne 0) { throw ('Live stability test failed: exit ' + $child.ExitCode) }
  $completed = [regex]::Match((Get-Content -LiteralPath $stdout -Raw), '(?m)^PASS: (\d+)-second soak,')
  if (-not $completed.Success -or [int]$completed.Groups[1].Value -lt $DurationSeconds) { throw 'No completed soak of the requested duration was reported.' }
  Write-Output 'PASS stability test and process sampling'
} finally {
  $child.Refresh()
  if (-not $child.HasExited) { Stop-Process -Id $child.Id -Force }
}
