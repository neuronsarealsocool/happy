@echo off
setlocal

set "PORT=8081"
if not "%~1"=="" set "PORT=%~1"

set "APP_ENV=development"
set "EXPO_OFFLINE=1"

if not defined HAPPY_AGENT_BIN set "HAPPY_AGENT_BIN=%LOCALAPPDATA%\AgenticMessenger\happy-agent\happy-agent.exe"
if exist "%HAPPY_AGENT_BIN%" (
    "%HAPPY_AGENT_BIN%" status | findstr /C:"Daemon is running" >nul
    if errorlevel 1 (
        if defined AGENTIC_AGENT_SOURCE (
            node "%~dp0scripts\agentic-agent.mjs" start
            if errorlevel 1 "%HAPPY_AGENT_BIN%" start
        ) else (
            "%HAPPY_AGENT_BIN%" start
        )
    )
)

echo Starting Agentic Messenger local web development server...
echo.
echo Local site: http://localhost:%PORT%
echo Changes under packages\happy-app will refresh automatically.
echo Press Ctrl+C in this window to stop the server.
echo.

pushd "%~dp0packages\happy-app"
node "%~dp0node_modules\expo\bin\cli" start --web --localhost --port %PORT% --max-workers 3
set "EXIT_CODE=%ERRORLEVEL%"
popd

exit /b %EXIT_CODE%
