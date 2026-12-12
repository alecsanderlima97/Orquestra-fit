@echo off
setlocal

set "SCRIPT=%TEMP%\OrquestraBridgeSetup-%RANDOM%.ps1"
set "URL=https://raw.githubusercontent.com/alecsanderlima97/Orquestra-fit/61e6802/scripts/controlid/OrquestraBridgeSetup.ps1"

echo Orquestra Bridge - configuracao da catraca Control iD
echo.
echo Este computador precisa estar na mesma rede local da catraca.
echo.

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -OutFile '%SCRIPT%'; & powershell.exe -NoProfile -ExecutionPolicy Bypass -File '%SCRIPT%'; exit $LASTEXITCODE"
set "EXITCODE=%ERRORLEVEL%"

if not "%EXITCODE%"=="0" (
  echo.
  echo O configurador terminou com erro. Leia a mensagem acima.
)

if exist "%SCRIPT%" del /q "%SCRIPT%" >nul 2>&1
echo.
pause
exit /b %EXITCODE%
