@echo off
rem Stops the GameHub server.
"%~dp0python\python.exe" "%~dp0app\gamehub.py" stop
timeout /t 2 >nul
