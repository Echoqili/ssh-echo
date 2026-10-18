param([string]$Executable = 'E:\download\SSH ECHO\ssh-echo.exe')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$profilePath = Join-Path ([IO.Path]::GetTempPath()) ('ssh-echo-guide-ui-' + [guid]::NewGuid())
$previousProfile = $env:WEBVIEW2_USER_DATA_FOLDER

function Find-OwnedElement([string[]]$Names, [int]$Seconds = 20) {
  $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
  do {
    foreach ($name in $Names) {
      $condition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $name)
      $element = $script:ownedRoot.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
      if ($element) { return $element }
    }
    Start-Sleep -Milliseconds 200
  } while ([DateTime]::UtcNow -lt $deadline)
  throw ('Element missing in this test window: ' + ($Names -join ' / '))
}

function Invoke-OwnedElement($Element) {
  $pattern = $Element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $pattern.Invoke()
}

try {
  $env:WEBVIEW2_USER_DATA_FOLDER = $profilePath
  $app = Start-Process -FilePath (Resolve-Path -LiteralPath $Executable).Path -PassThru -WindowStyle Hidden
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  do {
    Start-Sleep -Milliseconds 200
    $app.Refresh()
    if ($app.HasExited) { throw 'Application exited before the guide check' }
  } while ($app.MainWindowHandle -eq 0 -and [DateTime]::UtcNow -lt $deadline)
  if ($app.MainWindowHandle -eq 0) { throw 'No main window' }
  $script:ownedRoot = [System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
  # Dismiss only this test profile's optional vault prompt; do not unlock or edit it.
  try { Invoke-OwnedElement (Find-OwnedElement @('跳过','Skip') 2) } catch { }
  Invoke-OwnedElement (Find-OwnedElement @('设置','Settings'))
  Invoke-OwnedElement (Find-OwnedElement @('使用指南','User guide'))
  $heading = Find-OwnedElement @('SSH ECHO 使用指南','SSH ECHO User Guide')
  $offline = Find-OwnedElement @('离线可读','Available offline')
  $quickStart = Find-OwnedElement @('快速开始','Quick start')
  if ($heading.Current.IsOffscreen -or $offline.Current.IsOffscreen -or $quickStart.Current.IsOffscreen) { throw 'Guide content is not visible' }
  [pscustomobject]@{
    Passed = $true; Pid = $app.Id
    Version = (Get-Item -LiteralPath $Executable).VersionInfo.ProductVersion
    Heading = $heading.Current.Name; Offline = $offline.Current.Name
  } | ConvertTo-Json -Compress
} finally {
  $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
  if ($app -and !$app.HasExited) { taskkill /PID $app.Id /T /F | Out-Null }
  $absolute = [IO.Path]::GetFullPath($profilePath)
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  if (!$absolute.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or ![IO.Path]::GetFileName($absolute).StartsWith('ssh-echo-guide-ui-')) { throw 'Refusing unexpected profile cleanup path' }
  if (Test-Path -LiteralPath $absolute) { Remove-Item -LiteralPath $absolute -Recurse -Force -ErrorAction SilentlyContinue }
}
