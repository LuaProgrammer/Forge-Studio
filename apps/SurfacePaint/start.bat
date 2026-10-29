@echo off
title SurfacePaint
cd /d "%~dp0"

rem Find Python: the "py" launcher first, then "python".
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 server\server.py %*
  goto :end
)
where python >nul 2>nul
if %errorlevel%==0 (
  python server\server.py %*
  goto :end
)
echo.
echo  Python was not found. Install Python 3.10 or newer from https://www.python.org/downloads/
echo  and tick "Add python.exe to PATH" during setup.
echo.

:end
pause
