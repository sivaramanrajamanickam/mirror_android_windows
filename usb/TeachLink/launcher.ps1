# TeachLink USB launcher
# - finds Firefox Portable on this USB and starts it with the TeachLink start page
# - keeps your Firefox profile safe if the USB is pulled out: it checks the profile when the
#   last session didn't end cleanly and restores damaged files from the last good backup
# - checks (read-only) whether this PC has Microsoft Office
# Writes only to the USB. No install, no registry changes, no admin rights.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms

$kit   = Split-Path -Parent $MyInvocation.MyCommand.Path      # ...\TeachLink
$root  = Split-Path -Parent $kit                              # USB folder holding START_TEACHLINK.bat
$state = Join-Path $kit 'state'
$downloads = Join-Path $kit 'Downloads'
New-Item -ItemType Directory -Force -Path $state, $downloads | Out-Null

function Say($text, $title = 'TeachLink', $icon = 'Information') {
  [System.Windows.Forms.MessageBox]::Show($text, $title, 'OK', $icon) | Out-Null
}

# ---------------------------------------------------------------- find Firefox Portable
$ff = $null
# Any "FirefoxPortable*" / "Firefox*Portable*" folder from portableapps.com. Each one carries both 32- and 64-bit
# Firefox and picks the right one itself. Windows 7/8 can only run the "Legacy" (115 ESR) build, so on old
# Windows a Legacy folder wins; on Windows 10/11 the newest non-Legacy one wins (ESR first: it can load the
# TeachLink add-on unsigned).
$oldWindows = [Environment]::OSVersion.Version.Major -lt 10
$found = @(Get-ChildItem -Path $root | Where-Object { $_.PSIsContainer -and $_.Name -like 'Firefox*Portable*' -and (Test-Path (Join-Path $_.FullName ($_.Name + '.exe'))) })
function Rank($n) {
  $legacy = $n -like '*Legacy*'
  if ($oldWindows) { if ($legacy) { return 0 } else { return 9 } }
  if ($legacy) { return 8 }
  if ($n -like '*ESR*') { return 0 }
  if ($n -like '*Developer*') { return 1 }
  return 2
}
$pick = $found | Sort-Object { Rank $_.Name } | Select-Object -First 1
if ($pick -and -not ($oldWindows -and -not ($pick.Name -like '*Legacy*'))) {
  $ff = @{ Dir = $pick.FullName; Exe = (Join-Path $pick.FullName ($pick.Name + '.exe')) }
}
if (-not $ff -and $oldWindows) {
  Say "This PC runs an older Windows (7 or 8), which needs 'Firefox Portable Legacy' (115 ESR).`n`nDownload it from portableapps.com and install it into:`n$root`n`nThen run START_TEACHLINK again." 'TeachLink setup' 'Warning'
  Start-Process 'https://portableapps.com/apps/internet/firefox-portable-legacy'
  exit 0
}
if (-not $ff) {
  Say "Firefox Portable isn't on this USB yet.`n`nDownload 'Firefox Portable ESR' from portableapps.com (it works on Windows 10 and 11, 32- and 64-bit) and install it into:`n$root`n`nThen run START_TEACHLINK again." 'TeachLink setup' 'Warning'
  Start-Process 'https://portableapps.com/apps/internet/firefox-portable-esr'
  exit 0
}
$profile = Join-Path $ff.Dir 'Data\profile'
New-Item -ItemType Directory -Force -Path $profile | Out-Null

# ---------------------------------------------------------------- profile safety
# Files that hold passwords, history, cookies, bookmarks and settings.
$critical = 'logins.json', 'key4.db', 'cert9.db', 'places.sqlite', 'favicons.sqlite', 'cookies.sqlite',
            'formhistory.sqlite', 'permissions.sqlite', 'content-prefs.sqlite', 'prefs.js', 'extensions.json', 'handlers.json', 'storage.sqlite'
$lock = Join-Path $state 'session.lock'

function Test-ProfileFile([string]$path) {
  if (-not (Test-Path $path)) { return $true }      # missing is fine (Firefox recreates it)
  $len = (Get-Item $path).Length
  $ext = [IO.Path]::GetExtension($path)
  if ($ext -eq '.sqlite' -or $ext -eq '.db') {
    if ($len -lt 100) { return $false }
    $fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
    try { $h = New-Object byte[] 100; [void]$fs.Read($h, 0, 100) } finally { $fs.Close() }
    if ([Text.Encoding]::ASCII.GetString($h, 0, 15) -ne 'SQLite format 3') { return $false }
    $page = [int]$h[16] * 256 + [int]$h[17]; if ($page -eq 1) { $page = 65536 }
    # A file cut short mid-write is not a whole number of pages (unless a journal can repair it).
    $journal = (Test-Path "$path-wal") -or (Test-Path "$path-journal")
    return ($journal -or ($page -ge 512 -and ($len % $page) -eq 0))
  }
  if ($ext -eq '.json') {
    if ($len -eq 0) { return $false }
    try { Get-Content -Raw -LiteralPath $path | ConvertFrom-Json | Out-Null; return $true } catch { return $false }
  }
  if ($ext -eq '.js') { return $len -gt 0 }
  return $true
}

function Restore-File([string]$name) {
  foreach ($gen in 'good.1', 'good.2') {
    $src = Join-Path $state "backup\$gen\$name"
    if ((Test-Path $src) -and (Test-ProfileFile $src)) {
      $dst = Join-Path $profile $name
      Remove-Item -Force -ErrorAction SilentlyContinue "$dst-wal", "$dst-shm", "$dst-journal"
      Copy-Item -Force $src "$dst.restoring"
      Move-Item -Force "$dst.restoring" $dst
      return $gen
    }
  }
  return $null
}

$recovered = @()
if (Test-Path $lock) {
  # Last time Firefox didn't close normally (USB pulled out, PC switched off...). Check everything.
  foreach ($name in $critical) {
    if (-not (Test-ProfileFile (Join-Path $profile $name))) {
      $from = Restore-File $name
      # Passwords need both files from the same backup.
      if ($name -eq 'logins.json' -or $name -eq 'key4.db') { [void](Restore-File 'logins.json'); [void](Restore-File 'key4.db') }
      $recovered += "$name" + ($(if ($from) { " (restored)" } else { " (no backup yet; Firefox will rebuild it)" }))
      if (-not $from) { Rename-Item -Force (Join-Path $profile $name) "$name.damaged-$(Get-Date -Format yyyyMMddHHmm)" -ErrorAction SilentlyContinue }
    }
  }
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $profile 'parent.lock'), (Join-Path $profile 'lock')
}

# ---------------------------------------------------------------- settings for this run
$downloadsJs = $downloads.Replace('\', '\\')
$userJs = Get-Content -Raw (Join-Path $kit 'firefox\user.js')
$userJs += "`r`nuser_pref(`"browser.download.dir`", `"$downloadsJs`");`r`n"
[IO.File]::WriteAllText((Join-Path $profile 'user.js'), $userJs)

# The TeachLink add-on (signed copy preferred; the unsigned copy works in Developer Edition).
$extDir = Join-Path $profile 'extensions'
New-Item -ItemType Directory -Force -Path $extDir | Out-Null
$xpi = @('firefox\teachlink-signed.xpi', 'firefox\teachlink.xpi') | ForEach-Object { Join-Path $kit $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($xpi) { Copy-Item -Force $xpi (Join-Path $extDir 'teachlink@teachlink.app.xpi') }

# Does this PC have Microsoft Office? (read-only registry check)
$office = ''
foreach ($pair in @(@('w', 'winword.exe'), @('x', 'excel.exe'), @('p', 'powerpnt.exe'))) {
  foreach ($hive in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths') {
    if (Test-Path (Join-Path $hive $pair[1])) { $office += $pair[0]; break }
  }
}

# Office files open in the PC's own Office (only for the apps it has).
$mimes = @{
  'w' = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'
  'x' = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'
  'p' = 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.ms-powerpoint'
}
$handlers = @{}
foreach ($k in $office.ToCharArray()) { foreach ($m in $mimes["$k"]) { $handlers[$m] = @{ action = 'useSystemDefault'; ask = $false } } }
$policies = @{ policies = @{ Handlers = @{ mimeTypes = $handlers }; DisableDefaultBrowserAgent = $true } } | ConvertTo-Json -Depth 8
foreach ($app in 'App\Firefox64', 'App\Firefox') {
  $d = Join-Path $ff.Dir $app
  if (Test-Path $d) { New-Item -ItemType Directory -Force -Path "$d\distribution" | Out-Null; [IO.File]::WriteAllText("$d\distribution\policies.json", $policies) }
}

# A fixed id for this USB stick, so your phone can "always allow" it.
$idFile = Join-Path $state 'usb-id.txt'
if (-not (Test-Path $idFile)) {
  $chars = 'abcdefghijkmnpqrstuvwxyz23456789'.ToCharArray()
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 24; $rng.GetBytes($b)
  [IO.File]::WriteAllText($idFile, (-join ($b | ForEach-Object { $chars[$_ % 32] })))
}
$vid = (Get-Content -Raw $idFile).Trim()

# ---------------------------------------------------------------- run Firefox
Set-Content -Path $lock -Value (Get-Date -Format o)
$start = 'file:///' + (Join-Path $kit 'start.html').Replace('\', '/') + "?vid=$vid&pc=$([uri]::EscapeDataString($env:COMPUTERNAME))&office=$office"
if ($recovered.Count) { $start += '&recovered=' + [uri]::EscapeDataString(($recovered -join ', ')) }
Start-Process -FilePath $ff.Exe -ArgumentList "`"$start`""

# Wait until every Firefox started from this USB has closed.
Start-Sleep -Seconds 8
$ffDir = $ff.Dir
do {
  Start-Sleep -Seconds 3
  $running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($ffDir, [StringComparison]::OrdinalIgnoreCase) }
} while ($running)

# ---------------------------------------------------------------- after a clean exit
try {
# Wipe the temporary passwords file, if you imported passwords this time.
Get-ChildItem -Path $downloads -Filter 'TeachLink-passwords-import*.csv' -ErrorAction SilentlyContinue | Remove-Item -Force

# Snapshot the profile's important files, then rotate: new -> good.1 -> good.2.
# Each step is a rename on the USB, so pulling the USB mid-way never leaves no good copy.
$allOk = $true
foreach ($name in $critical) { if (-not (Test-ProfileFile (Join-Path $profile $name))) { $allOk = $false } }
if ($allOk) {
  $bk = Join-Path $state 'backup'
  $new = Join-Path $bk 'new'
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $new
  New-Item -ItemType Directory -Force -Path $new | Out-Null
  foreach ($name in $critical) { $p = Join-Path $profile $name; if (Test-Path $p) { Copy-Item -Force $p $new } }
  if (Test-Path "$bk\good.2") { Remove-Item -Recurse -Force "$bk\good.2" }
  if (Test-Path "$bk\good.1") { Rename-Item "$bk\good.1" 'good.2' }
  Rename-Item $new 'good.1'
}
Remove-Item -Force $lock
} catch { }  # never let a backup problem look like a launch failure
exit 0
