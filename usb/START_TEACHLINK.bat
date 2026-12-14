@echo off
rem TeachLink USB launcher. Installs nothing and needs no administrator rights.
title TeachLink
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0TeachLink\launcher.ps1"
if %errorlevel% neq 0 (
  rem PowerShell scripts blocked on this PC: start Firefox directly (no crash-safety backup this time).
  for %%F in (FirefoxPortable FirefoxPortableDeveloper FirefoxDeveloperEditionPortable) do (
    if exist "%~dp0%%F\%%F.exe" (
      start "" "%~dp0%%F\%%F.exe" "file:///%~dp0TeachLink/start.html"
      exit /b 0
    )
  )
  echo Firefox Portable was not found next to this file. See README.txt.
  pause
)
