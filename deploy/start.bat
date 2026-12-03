@echo off
rem Starts the GameHub server in the background (if it is not running) and opens the app.
set "ROOT=%~dp0"
"%ROOT%python\python.exe" "%ROOT%app\gamehub.py" status | find "running" >nul
if errorlevel 1 start "" "%ROOT%python\pythonw.exe" "%ROOT%app\gamehub.py" serve
"%ROOT%python\python.exe" "%ROOT%app\gamehub.py" open
if errorlevel 1 pause
