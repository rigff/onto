@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem Собирает exe и установщик Onto через tauri build и кладет их в release.
rem Аргумент --no-pause отключает паузу в конце (для запуска из скриптов).
rem Аргумент --fast передает сборку в build-fast.bat (быстрый exe без установщика).

if /i "%~1"=="--fast" goto :fast_mode

where npm >nul 2>nul
if errorlevel 1 (
  echo [onto] npm не найден. Установите Node.js и повторите.
  goto :fail
)

if not exist node_modules (
  echo [onto] Установка зависимостей...
  call npm ci
  if errorlevel 1 goto :fail
)

echo [onto] Сборка exe, это может занять несколько минут...
call npm run tauri:build
if errorlevel 1 goto :fail

set "EXE=src-tauri\target\release\onto.exe"
if not exist "%EXE%" (
  echo [onto] Не найден %EXE%
  goto :fail
)

if not exist release mkdir release
copy /y "%EXE%" "release\onto.exe" >nul
for %%I in (src-tauri\target\release\bundle\nsis\*.exe) do copy /y "%%I" "release\" >nul

echo [onto] Готово: release\onto.exe и установщик Onto_*_x64-setup.exe
if /i not "%~1"=="--no-pause" pause
exit /b 0

:fail
echo [onto] Сборка не удалась.
if /i not "%~1"=="--no-pause" pause
exit /b 1

:fast_mode
call "%~dp0build-fast.bat" %2
exit /b %errorlevel%
