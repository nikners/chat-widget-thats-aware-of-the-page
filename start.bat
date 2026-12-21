@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

rem ---------------------------------------------------------------------------
rem Defaults. Anything already set in the shell or .env wins, because lib/env.js
rem gives real environment variables precedence over .env. start.bat only fills
rem in values nobody configured, so a double-click start is immediately usable
rem while a plain `node server.js` keeps its documented defaults (analytics off).
rem ---------------------------------------------------------------------------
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
      rem For these, a value from the shell outranks .env.
      if "!lineKey!"=="ANALYTICS_MODE" if not defined ANALYTICS_MODE set "ANALYTICS_MODE=!lineVal!"
      if "!lineKey!"=="ADMIN_TOKEN" if not defined ADMIN_TOKEN set "ADMIN_TOKEN=!lineVal!"
      if "!lineKey!"=="ANALYTICS_HMAC_SECRET" if not defined ANALYTICS_HMAC_SECRET set "ANALYTICS_HMAC_SECRET=!lineVal!"
      if "!lineKey!"=="ANALYTICS_DIR" if not defined ANALYTICS_DIR set "ANALYTICS_DIR=!lineVal!"
      if "!lineKey!"=="ANALYTICS_RETENTION_DAYS" if not defined ANALYTICS_RETENTION_DAYS set "ANALYTICS_RETENTION_DAYS=!lineVal!"
    )
  )
)

rem Analytics on by default for the launcher (demo mode stores events without
rem requiring widget attribution). Explicit .env/shell values are untouched.
if not defined ANALYTICS_MODE set "ANALYTICS_MODE=demo"
if not defined ANALYTICS_DIR set "ANALYTICS_DIR=./data"
if not defined ANALYTICS_RETENTION_DAYS set "ANALYTICS_RETENTION_DAYS=90"

rem Admin token: reuse the environment/.env value, else a persisted local one.
set "ADMIN_TOKEN_SOURCE="
if defined ADMIN_TOKEN set "ADMIN_TOKEN_SOURCE=environment or .env"
if not defined ADMIN_TOKEN (
  for /f "usebackq tokens=1,* delims= " %%A in (`node scripts\ensure-local-secrets.js admin`) do (
    set "ADMIN_TOKEN=%%B"
    if "%%A"=="GENERATED" (set "ADMIN_TOKEN_SOURCE=generated") else (set "ADMIN_TOKEN_SOURCE=.admin-token")
  )
)

rem Stable HMAC secret so session/page hashes survive restarts.
set "HMAC_SOURCE="
if defined ANALYTICS_HMAC_SECRET set "HMAC_SOURCE=environment or .env"
if not defined ANALYTICS_HMAC_SECRET (
  for /f "usebackq tokens=1,* delims= " %%A in (`node scripts\ensure-local-secrets.js hmac`) do (
    set "ANALYTICS_HMAC_SECRET=%%B"
    if "%%A"=="GENERATED" (set "HMAC_SOURCE=generated") else (set "HMAC_SOURCE=.analytics-secret")
  )
)

echo Starting backend on http://%HOST%:%PORT%/  (analytics: %ANALYTICS_MODE%)
start "Chat Widget backend" cmd /k "node server.js"

if /i not "%START_DEMO%"=="0" (
  echo Starting demo pages on http://%DEMO_HOST%:%DEMO_PORT%/
  start "Chat Widget demo" cmd /k "node demo-server.js"
)

echo.
echo Configuration:
echo   Analytics mode : !ANALYTICS_MODE!
echo   Analytics dir  : !ANALYTICS_DIR!  (retention !ANALYTICS_RETENTION_DAYS! days)
echo   Admin token    : !ADMIN_TOKEN_SOURCE!
if "!ADMIN_TOKEN_SOURCE!"=="generated" echo   Generated token: !ADMIN_TOKEN!
echo   HMAC secret    : !HMAC_SOURCE!
echo.
echo URLs:
echo   Product:    http://%HOST%:%PORT%/
echo   Pricing:    http://%HOST%:%PORT%/pricing
echo   Sign in:    http://%HOST%:%PORT%/login
echo   Sign up:    http://%HOST%:%PORT%/signup
echo   Dashboard:  http://%HOST%:%PORT%/dashboard
echo   Admin:      http://%HOST%:%PORT%/admin/analytics
if /i not "%START_DEMO%"=="0" echo   Demo page:  http://%DEMO_HOST%:%DEMO_PORT%/product.html
echo.
echo Set START_DEMO=0 in .env to skip the demo server. No browser is opened.
echo Manual `node server.js` keeps its defaults (analytics off, no generated token).
echo.
rem Give a double-clicked window time to be read; harmless in a shell.
timeout /t 8 >nul 2>&1
endlocal
