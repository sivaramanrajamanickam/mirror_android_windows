# TeachLink: finish cleanly and eject the USB. Needs no administrator rights.
# Run by EJECT_TEACHLINK.bat (from a copy in %TEMP%, so nothing on the USB stays open), or by the
# launcher when you answer "Yes" to "Eject the USB now?".
#  1. Ask programs started from the USB (TeachLink's Firefox) to close normally, so they save properly.
#  2. Only if they are still running after 20 seconds, stop them (TeachLink repairs Firefox next time).
#  3. Wait for TeachLink's own launcher to finish saving its backup.
#  4. Ask Windows to eject the USB, and say whether it is safe to pull it out.
param([Parameter(Mandatory = $true)][string]$Drive, [switch]$FromLauncher)

$ErrorActionPreference = 'SilentlyContinue'
Set-Location $env:TEMP; [Environment]::CurrentDirectory = $env:TEMP   # don't hold the USB open ourselves
Add-Type -AssemblyName System.Windows.Forms
$Drive = $Drive.Substring(0, 2) + '\'      # "E:\"
function OnUsb { Get-Process | Where-Object { $p = $null; try { $p = $_.Path } catch { }; $p -and $p.StartsWith($Drive, [StringComparison]::OrdinalIgnoreCase) } }
function Say($text, $icon) { [void][Windows.Forms.MessageBox]::Show($text, 'TeachLink', 'OK', $icon) }

if (-not $FromLauncher) {
  Start-Sleep -Seconds 1
  $procs = @(OnUsb)
  if ($procs.Count) {
    foreach ($p in $procs) { try { [void]$p.CloseMainWindow() } catch { } }   # like clicking X: Firefox saves and closes
    for ($i = 0; $i -lt 40 -and @(OnUsb).Count; $i++) { Start-Sleep -Milliseconds 500 }
    foreach ($p in @(OnUsb)) { try { $p.Kill() } catch { } }                 # still running after 20 s
    Start-Sleep -Seconds 2
  }
  # Let TeachLink's launcher finish its backup (it runs from C:\Windows, so it isn't in the list above).
  for ($i = 0; $i -lt 90; $i++) {
    $busy = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*TeachLink\launcher.ps1*' }
    if (-not $busy) { break }
    Start-Sleep -Seconds 1
  }
}

# Close File Explorer windows that show the USB (they keep it "in use").
function Close-ExplorerOnUsb {
  foreach ($w in @((New-Object -ComObject Shell.Application).Windows())) {
    $path = $null; try { $path = $w.Document.Folder.Self.Path } catch { }
    if ($path -and $path.StartsWith($Drive, [StringComparison]::OrdinalIgnoreCase)) { try { $w.Quit() } catch { } }
  }
}

# Which programs have files on the USB open? (Windows' Restart Manager; works without admin rights.)
function Get-Holders {
  if (-not ('TL.Rm' -as [type])) {
    Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
namespace TL { public static class Rm {
  [StructLayout(LayoutKind.Sequential)] struct UNIQUE_PROCESS { public int Pid; public System.Runtime.InteropServices.ComTypes.FILETIME Start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct INFO { public UNIQUE_PROCESS P;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Svc;
    public int Type; public int Status; public int Session; [MarshalAs(UnmanagedType.Bool)] public bool Restartable; }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, string key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint n, string[] files, uint a, IntPtr b, uint c, string[] d);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint need, ref uint n, [In, Out] INFO[] info, ref uint reasons);
  public static List<string> Who(string[] files) {
    var r = new List<string>(); uint h; if (RmStartSession(out h, 0, Guid.NewGuid().ToString()) != 0) return r;
    try {
      if (RmRegisterResources(h, (uint)files.Length, files, 0, IntPtr.Zero, 0, null) != 0) return r;
      uint need = 0, n = 0, why = 0; int e = RmGetList(h, out need, ref n, null, ref why);
      if (e == 234 && need > 0) { var a = new INFO[need]; n = need; if (RmGetList(h, out need, ref n, a, ref why) == 0) for (int i = 0; i < n; i++) r.Add(a[i].App + "|" + a[i].P.Pid); }
    } finally { RmEndSession(h); }
    return r;
  } } }
"@
  }
  $files = @(Get-ChildItem -LiteralPath $Drive -Recurse -File -Force -ErrorAction SilentlyContinue | Select-Object -First 4000 -ExpandProperty FullName)
  if (-not $files.Count) { return @() }
  return @([TL.Rm]::Who($files) | Sort-Object -Unique)
}

function Try-Eject {
  [GC]::Collect()
  $item = (New-Object -ComObject Shell.Application).Namespace(17).ParseName($Drive)
  if ($item) { $item.InvokeVerb('Eject') }
  for ($i = 0; $i -lt 16 -and (Test-Path $Drive); $i++) { Start-Sleep -Milliseconds 500 }
  return -not (Test-Path $Drive)
}

Close-ExplorerOnUsb
$ok = $false
for ($try = 1; $try -le 3 -and -not $ok; $try++) {
  $ok = Try-Eject
  if (-not $ok) {
    # Programs started from the USB that came back, or a program with a file open: close it normally.
    foreach ($p in @(OnUsb)) { try { [void]$p.CloseMainWindow() } catch { } }
    Close-ExplorerOnUsb
    Start-Sleep -Seconds 4   # an antivirus scan of the new files usually ends within seconds
  }
}

if ($ok) {
  Say "All done. It's safe to remove the USB now." 'Information'
} else {
  $who = @(Get-Holders)
  $names = ($who | ForEach-Object { $_.Split('|')[0] } | Sort-Object -Unique) -join ', '
  $why = if ($names) { "These programs still have files on the USB open: $names.`nClose them (or save your work in them), then run EJECT_TEACHLINK again." }
         else { "No program has a file open there, so it's most likely Windows Defender or the search indexer still scanning the new files. Wait 30 seconds, then run EJECT_TEACHLINK again." }
  Say ("Windows is still using the USB, so it wasn't ejected.`n`n$why`n`n" +
       "If you have to pull it out anyway: TeachLink's own files are already saved and backed up, and it repairs " +
       "Firefox's data by itself next time.") 'Warning'
}
