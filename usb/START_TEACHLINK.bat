@echo off
rem TeachLink USB launcher. Installs nothing and needs no administrator rights.
title TeachLink
rem Work from TEMP, not the USB, so Windows can eject the USB when TeachLink is done.
cd /d "%TEMP%"
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0TeachLink\launcher.ps1"
if %errorlevel% equ 0 exit /b 0

rem PowerShell scripts blocked on this PC: start Firefox directly (no crash-safety backup this time).
rem Windows 10/11 use the newest Firefox Portable; Windows 7/8 need Firefox Portable Legacy (115 ESR).
set "LIST=FirefoxPortableESR FirefoxPortable FirefoxPortableDeveloper FirefoxDeveloperEditionPortable FirefoxPortableLegacy115 FirefoxPortableLegacy"
ver | find " 10." >nul || set "LIST=FirefoxPortableLegacy115 FirefoxPortableLegacy"
for %%F in (%LIST%) do (
  if exist "%~dp0%%F\%%F.exe" (
    start "" "%~dp0%%F\%%F.exe" "file:///%~dp0TeachLink/start.html"
    exit /b 0
  )
)
echo Firefox Portable was not found next to this file. See README.txt.
pause
