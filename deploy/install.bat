@echo off
setlocal
rem Installs GameHub, or updates an existing installation (the shop's data is kept).
rem Usage: install.bat            -> installs to C:\GameHub
rem        install.bat D:\GameHub -> installs somewhere else

set "SRC=%~dp0"
set "TARGET=%~1"
if "%TARGET%"=="" set "TARGET=C:\GameHub"

echo.
echo ==== GameHub: install / update into %TARGET% ====
echo.

net session >nul 2>&1
if errorlevel 1 (
  echo NOTE: not running as administrator. GameHub will work on this PC, but
  echo       to let tablets/other PCs connect, right-click install.bat and
  echo       choose "Run as administrator".
  echo.
)

if exist "%TARGET%\python\python.exe" if exist "%TARGET%\app\gamehub.py" (
  echo Stopping the running server...
  "%TARGET%\python\python.exe" "%TARGET%\app\gamehub.py" stop
)

if /I "%SRC%"=="%TARGET%\" goto setup

echo Copying program files...
robocopy "%SRC%python" "%TARGET%\python" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto fail
robocopy "%SRC%app" "%TARGET%\app" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto fail
copy /Y "%SRC%*.bat" "%TARGET%\" >nul
copy /Y "%SRC%*.txt" "%TARGET%\" >nul

:setup
"%TARGET%\python\python.exe" "%TARGET%\app\gamehub.py" setup
if errorlevel 1 goto fail

echo.
echo ==== Done. Starting GameHub... ====
call "%TARGET%\start.bat"
echo.
pause
exit /b 0

:fail
echo.
echo ==== Something went wrong. Nothing in %TARGET%\data was deleted. ====
pause
exit /b 1
