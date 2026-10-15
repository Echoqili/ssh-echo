param([Parameter(Mandatory=$true)][int]$AppPid, [Parameter(Mandatory=$true)][string]$SavePath, [string]$DefaultName)
$ErrorActionPreference = 'Stop'
$destination = [IO.Path]::GetFullPath($SavePath)
$parent = [IO.DirectoryInfo]([IO.Path]::GetDirectoryName($destination))
if ($parent.Name -notlike 'ssh-echo-file-ui-*' -or $parent.Parent.FullName -ne [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')) {
  throw 'Save destination is outside the test-owned temporary directory.'
}
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TestSaveDialog {
  public delegate bool EnumProc(IntPtr handle, IntPtr data);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr data);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr data);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr handle, StringBuilder name, int count);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr handle);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr handle, uint command);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr handle);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageTimeoutW")] public static extern IntPtr SendControlMessage(IntPtr handle, uint msg, IntPtr wparam, IntPtr lparam, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr handle, uint msg, IntPtr wparam, IntPtr lparam);
  public static bool OwnedBy(IntPtr window, uint pid) {
    for (int depth = 0; window != IntPtr.Zero && depth < 8; depth++) {
      uint owner; GetWindowThreadProcessId(window, out owner);
      if (owner == pid) return true;
      window = GetWindow(window, 4);
    }
    return false;
  }
  public static string Describe(uint pid) {
    var output = new StringBuilder();
    EnumWindows((window, unused) => {
      uint owner; GetWindowThreadProcessId(window, out owner);
      var kind = new StringBuilder(256); GetClassName(window, kind, 256);
      if (!OwnedBy(window, pid)) return true;
      output.AppendLine("Window class: " + kind + " pid=" + owner + " owned=" + OwnedBy(window, pid));
      if (kind.ToString() == "#32770") EnumChildWindows(window, (child, ignored) => {
        var name = new StringBuilder(256); GetClassName(child, name, 256);
        var parent = new StringBuilder(256); GetClassName(GetParent(child), parent, 256);
        output.AppendLine("Control: " + name + " id=" + GetDlgCtrlID(child) + " parent=" + parent); return true;
      }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    return output.ToString();
  }
  public static bool Save(uint pid, string path) {
    bool selected = false;
    EnumWindows((window, unused) => {
      uint owner; GetWindowThreadProcessId(window, out owner);
      var name = new StringBuilder(256); GetClassName(window, name, 256);
      if (name.ToString() != "#32770" || !OwnedBy(window, pid)) return true;
      IntPtr filename = IntPtr.Zero, button = IntPtr.Zero;
      EnumChildWindows(window, (child, ignored) => {
        var kind = new StringBuilder(256); GetClassName(child, kind, 256);
        int id = GetDlgCtrlID(child);
        var parent = new StringBuilder(256); GetClassName(GetParent(child), parent, 256);
        if (kind.ToString() == "Edit" && id == 1001 && parent.ToString() == "ComboBox") filename = child;
        if (kind.ToString() == "Button" && id == 1) button = child;
        return true;
      }, IntPtr.Zero);
      if (filename == IntPtr.Zero || button == IntPtr.Zero) return true;
      IntPtr result;
      SendControlMessage(filename, 0x00B1, IntPtr.Zero, new IntPtr(-1), 2, 1000, out result);
      foreach (char character in path) {
        if (SendControlMessage(filename, 0x0102, new IntPtr(character), IntPtr.Zero, 2, 1000, out result) == IntPtr.Zero) return true;
      }
      // Commit the edit by moving focus, as a real click on Save would do.
      SendControlMessage(window, 0x0028, button, new IntPtr(1), 2, 1000, out result);
      selected = PostMessage(button, 0x00F5, IntPtr.Zero, IntPtr.Zero);
      return !selected;
    }, IntPtr.Zero);
    return selected;
  }
}
"@
$deadline = [DateTime]::UtcNow.AddSeconds(20)
while ([DateTime]::UtcNow -lt $deadline) {
  if ([TestSaveDialog]::Save([uint32]$AppPid, $destination)) {
    Write-Output 'PASS native Save dialog chose only the test destination'
    exit 0
  }
  Start-Sleep -Milliseconds 200
}
Write-Output ([TestSaveDialog]::Describe([uint32]$AppPid))
throw 'Native Save dialog controls unavailable within 20 seconds.'
