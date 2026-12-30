@echo off
setlocal
title BiS Finder
cd /d "%~dp0"
if not exist "site\simc.bin" (echo Some files are missing. Unzip the whole folder first, then try again. & pause & exit /b 1)
set "PY=py -3"
%PY% --version >nul 2>&1 || set "PY=python"
%PY% --version >nul 2>&1 || (echo Python is not installed. Get it from python.org & pause & exit /b 1)
%PY% serve.py
if errorlevel 1 pause
