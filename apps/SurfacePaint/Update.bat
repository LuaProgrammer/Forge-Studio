@echo off
title SurfacePaint update
rem Updates SurfacePaint to the latest release; your projects, exports, settings and Custom Imports are kept.
rem (One line on purpose: the update may replace this file while it runs.)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server\update.ps1" & exit /b
