@echo off
chcp 65001 >nul
title PowerTools Service
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Can cai Node.js 20.12 tro len: https://nodejs.org
) else (
  node serve.js
)
pause
