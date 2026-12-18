@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

rem Defaults. Values in .env win, so the printed URLs match what Node serves.
set "PORT=3100"
set "DEMO_PORT=8180"
set "HOST=127.0.0.1"
set "DEMO_HOST=127.0.0.1"
set "START_DEMO=1"

if exist ".env" (
  for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do (
    set "lineKey=%%A"
    set "lineVal=%%B"
    set "lineKey=!lineKey: =!"
    if defined lineVal (
      set "lineVal=!lineVal:"=!"
      if "!lineKey!"=="PORT" set "PORT=!lineVal!"
      if "!lineKey!"=="DEMO_PORT" set "DEMO_PORT=!lineVal!"
      if "!lineKey!"=="HOST" set "HOST=!lineVal!"
      if "!lineKey!"=="DEMO_HOST" set "DEMO_HOST=!lineVal!"
      if "!lineKey!"=="START_DEMO" set "START_DEMO=!lineVal!"
    )
  )
)

echo Starting backend: http://%HOST%:%PORT%/
start "Chat Widget backend" cmd /k "node server.js"

if /i not "%START_DEMO%"=="0" (
  echo Starting demo pages: http://%DEMO_HOST%:%DEMO_PORT%/
  start "Chat Widget demo" cmd /k "node demo-server.js"
)

echo.
echo URLs (from .env / defaults):
echo   Product:   http://%HOST%:%PORT%/
echo   Pricing:   http://%HOST%:%PORT%/pricing
echo   Sign in:   http://%HOST%:%PORT%/login
echo   Sign up:   http://%HOST%:%PORT%/signup
echo   Dashboard: http://%HOST%:%PORT%/dashboard
echo   Demo page: http://%DEMO_HOST%:%DEMO_PORT%/product.html
echo.
echo Set START_DEMO=0 in .env to skip the demo server. No browser is opened.
endlocal
