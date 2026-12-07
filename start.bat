@echo off
chcp 65001 > nul
setlocal

echo ============================================
echo   FitSpace AI - Backend ^& Frontend Start
echo ============================================

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

if not exist "%ROOT_DIR%\backend\.env" (
    if "%OPENAI_API_KEY%"=="" (
        echo [Notice] backend\.env file not found.
        set /p OPENAI_API_KEY="Enter OpenAI API Key (sk-...): "
    )
)

echo [1/2] Starting Backend (Port 8000)...
start "FitSpace Backend (8000)" /D "%ROOT_DIR%\backend" cmd /k "python -m uvicorn main:app --reload --port 8000"

echo [2/2] Starting Frontend (Port 4000)...
start "FitSpace Frontend (4000)" /D "%ROOT_DIR%\frontend" cmd /k "npm run dev"

timeout /t 3 /nobreak > nul
start http://localhost:4000

echo Done! Opening http://localhost:4000
endlocal
