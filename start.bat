@echo off
chcp 65001 > nul
setlocal

echo ============================================
echo   RoomSetter AI - Backend & Frontend Start
echo ============================================

cd /d "%~dp0"

if not exist "backend\.env" (
    if "%OPENAI_API_KEY%"=="" (
        echo [안내] backend\.env 파일이나 OPENAI_API_KEY 환경 변수가 없습니다.
        set /p OPENAI_API_KEY="OpenAI API Key를 입력하세요 (sk-...): "
    )
)

echo [1/2] 백엔드 서버(Port 8000)를 시작합니다...
start "RoomSetter Backend (8000)" cmd /k "cd /d "%~dp0backend" && uvicorn main:app --reload --port 8000"

echo [2/2] 프론트엔드 서버(Port 4000)를 시작합니다...
start "RoomSetter Frontend (4000)" cmd /k "cd /d "%~dp0frontend" && npm run dev"

timeout /t 3 /nobreak > nul
start http://localhost:4000

echo 실행 완료! 브라우저에서 http://localhost:4000 이 열립니다.
endlocal
