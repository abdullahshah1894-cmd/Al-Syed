@echo off
echo Starting Mobile Shop ERP Servers...

start "ERP Backend (Port 5000)" cmd /k "cd /d %~dp0backend && node server.js"
start "ERP Frontend (Port 5173)" cmd /k "cd /d %~dp0 && npm run dev"

echo Both servers started in background windows.
echo Frontend: http://localhost:5173
echo Backend:  http://localhost:5000
