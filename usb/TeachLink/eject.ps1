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

# Windows' own "Eject" (same as right-click > Eject in File Explorer).
[GC]::Collect()
$item = (New-Object -ComObject Shell.Application).Namespace(17).ParseName($Drive)
if ($item) { $item.InvokeVerb('Eject') }
for ($i = 0; $i -lt 16 -and (Test-Path $Drive); $i++) { Start-Sleep -Milliseconds 500 }

if (-not (Test-Path $Drive)) {
  Say "All done. It's safe to remove the USB now." 'Information'
} else {
  Say ("Windows is still using the USB, so it wasn't ejected.`n`n" +
       "Usually it's a File Explorer window showing the USB, or an antivirus scan. Close File Explorer windows " +
       "on the USB, wait 10 seconds, then run EJECT_TEACHLINK again.`n`n" +
       "If you have to pull it out anyway: TeachLink's own files are already saved and backed up, and it repairs " +
       "Firefox's data by itself next time.") 'Warning'
}
