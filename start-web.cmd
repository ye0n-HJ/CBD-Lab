@echo off
setlocal
pushd "%~dp0" || exit /b 1

rem Second pass: run the server with input from NUL. When Ctrl+C is pressed,
rem cmd then answers its own "Terminate batch job (Y/N)?" prompt and closes at once.
if "%~1"=="--cbd-run" goto run_server

python -c "import sys; sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
  set "labPython=python"
  goto start_server
)
py -3 -c "import sys; sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
  set "labPython=py -3"
  goto start_server
)
echo Python 3.10 or newer is required. Install Python and run this file again.
pause
popd
exit /b 1

:start_server
call "%~f0" --cbd-run %* <nul
set "labExit=%errorlevel%"
if not "%labExit%"=="0" pause
popd
exit /b %labExit%

:run_server
shift
%labPython% -B web_server.py %1 %2 %3 %4 %5 %6 %7 %8 %9
exit /b %errorlevel%
