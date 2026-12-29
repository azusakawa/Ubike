@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo 需要 Node.js & pause & exit /b 1)
node server.js