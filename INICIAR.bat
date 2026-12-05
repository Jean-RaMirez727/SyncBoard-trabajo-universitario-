@echo off
REM ============================================================
REM  SyncBoard - Doble clic aqui para revisar requisitos e iniciar
REM  (Este archivo solo abre el script de PowerShell iniciar.ps1)
REM ============================================================
title SyncBoard
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0iniciar.ps1"
echo.
pause
