@echo off
title VectorForge
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js was not found. Install it from https://nodejs.org ^(LTS^) and run this again.
  echo  Or just double-click VectorForge.html - it needs nothing installed.
  echo.
  pause
  exit /b
)
if not exist node_modules call npm install
call npm run dev -- --open
pause
