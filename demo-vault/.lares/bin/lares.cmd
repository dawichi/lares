@echo off
rem The `lares` command for this vault on Windows (LARES-033): the same as .lares/bin/lares.
rem Not yet verified on Windows (Windows is experimental; LARES-081).
setlocal
for %%I in ("%~dp0..\..") do set "VAULT=%%~fI"
where bun >nul 2>nul || (echo lares: Bun is not on PATH. Install the Bun version pinned in %VAULT%\.lares\manifest.yaml. 1>&2 & exit /b 2)
set LARES_SHIM=1
set "LARES_VAULT=%VAULT%"
rem --config: the vault's bunfig applies from any working folder (no install at run time, the @lares scope closed).
bun --config="%VAULT%\.lares\app\bunfig.toml" "%VAULT%\.lares\app\cli\src\main.ts" %*
exit /b %ERRORLEVEL%
