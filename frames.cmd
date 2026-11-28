@echo off
where node >nul 2>nul
if errorlevel 1 (
  echo FRAMES requires Node.js 24 LTS. Install it, then run this command again. 1>&2
  exit /b 1
)
node "%~dp0bin\frames.mjs" %*
