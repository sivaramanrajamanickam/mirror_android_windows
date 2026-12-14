@echo off
rem Close TeachLink cleanly and eject this USB. Needs no administrator rights.
rem The work runs from a copy in your TEMP folder, so nothing on the USB stays in use.
cd /d "%TEMP%"
copy /y "%~dp0TeachLink\eject.ps1" "%TEMP%\teachlink-eject.ps1" >nul
start "" /D "%TEMP%" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%TEMP%\teachlink-eject.ps1" -Drive "%~d0\"
exit
