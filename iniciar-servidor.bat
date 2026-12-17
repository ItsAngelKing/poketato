@echo off
chcp 65001 >nul
title Servidor Poketato
cd /d "%~dp0"

rem El servidor necesita Java 17 o superior. El "java" del PATH puede ser
rem uno antiguo (Java 8), asi que se buscan otras instalaciones conocidas.
set "JAVA="
rem Primero, el Java que viene con el juego (carpeta jdk, la crea este archivo si hace falta)
for /d %%d in ("%~dp0jdk\jdk-*") do if not defined JAVA call :try "%%~d\bin\java.exe"
if not defined JAVA if defined JAVA_HOME call :try "%JAVA_HOME%\bin\java.exe"
if not defined JAVA for /f "delims=" %%j in ('where java 2^>nul') do if not defined JAVA call :try "%%j"
if not defined JAVA for /d %%d in ("%ProgramFiles%\Java\*" "%ProgramFiles%\Eclipse Adoptium\*" "%ProgramFiles%\Microsoft\jdk*" "%ProgramFiles%\Zulu\*" "%ProgramFiles%\Amazon Corretto\*" "%USERPROFILE%\.jdks\*") do if not defined JAVA call :try "%%~d\bin\java.exe"
if not defined JAVA for /d %%d in ("%USERPROFILE%\.vscode\extensions\redhat.java-*") do for /d %%r in ("%%~d\jre\*") do if not defined JAVA call :try "%%~r\bin\java.exe"

rem Sin Java 17: se descarga una copia portatil (Eclipse Temurin, ~190 MB) en la carpeta jdk.
if not defined JAVA (
  echo.
  echo  No se encontro Java 17 o superior. Descargando una copia portatil de adoptium.net ^(~190 MB^)...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $z=Join-Path $env:TEMP 'poketato-jdk17.zip'; Invoke-WebRequest -UseBasicParsing 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse' -OutFile $z; Expand-Archive -Force $z '%~dp0jdk'; Remove-Item $z"
  for /d %%d in ("%~dp0jdk\jdk-*") do if not defined JAVA call :try "%%~d\bin\java.exe"
)

if not defined JAVA (
  echo.
  echo  No se pudo descargar Java 17. Revisa la conexion a internet.
  echo  Instala Java 21 desde https://adoptium.net y vuelve a abrir este archivo.
  echo.
  pause
  exit /b 1
)

echo Arrancando el servidor de Poketato con Java %MAJOR%...
echo   %JAVA%
start "" cmd /c "timeout /t 5 >nul & start http://localhost:8080"
"%JAVA%" server\PoketatoServer.java %*
pause
exit /b

rem ---------------------------------------------------------------------------
rem :try ruta\java.exe  ->  si es Java 17 o superior, la guarda en JAVA
:try
if not exist "%~1" exit /b
set "VER="
rem Java 8 no entiende --version (falla y VER queda vacio).
rem (con "call" y comillas, las rutas con espacios o parentesis no rompen el for)
for /f "usebackq tokens=2" %%v in (`call "%~1" --version 2^>nul`) do if not defined VER set "VER=%%v"
if not defined VER exit /b
set "MAJOR="
for /f "delims=.-+" %%m in ("%VER%") do set "MAJOR=%%m"
if not defined MAJOR exit /b
if %MAJOR% GEQ 17 set "JAVA=%~1"
exit /b
