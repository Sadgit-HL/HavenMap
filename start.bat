@echo off
rem Serves this repo over HTTP and opens the map and the campaign page.
rem Usage: start.bat [port]   (default 8080). Needs Python 3 on PATH (py, python or python3).
title HavenMap
set "PORT=%~1"
if "%PORT%"=="" set "PORT=8080"
cd /d "%~dp0"

set "PY="
where py >nul 2>&1 && set "PY=py"
if not defined PY where python >nul 2>&1 && set "PY=python"
if not defined PY where python3 >nul 2>&1 && set "PY=python3"
if not defined PY (
    echo Python 3 was not found. Install it from https://www.python.org and run start.bat again.
    pause
    exit /b 1
)

echo Serving %CD% at http://localhost:%PORT%/  (Ctrl+C to stop)
start "" http://localhost:%PORT%/
start "" http://localhost:%PORT%/campaign/
%PY% -m http.server %PORT%
