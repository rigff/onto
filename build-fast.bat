@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem Быстрая сборка exe для повседневных правок: vite build без проверки типов и
rem cargo build --profile fast (без LTO, инкрементально), без установщика.
rem Кладет release\onto.exe. Аргументы: --no-pause, --check (прогнать typecheck).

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

if /i "%~1"=="--check" (
  echo [onto] Проверка типов...
  call npm run typecheck
  if errorlevel 1 goto :fail
)

echo [onto] Сборка фронтенда (vite build)...
call npx vite build
if errorlevel 1 goto :fail

echo [onto] Быстрая сборка exe (профиль fast)...
pushd src-tauri
rem tauri/custom-protocol обязателен: без него Tauri считает сборку отладочной
rem и грузит devUrl 127.0.0.1:1420 вместо вшитого dist (как делает tauri build).
cargo build --profile fast --features tauri/custom-protocol
if errorlevel 1 (
  popd
  goto :fail
)
popd

set "EXE=src-tauri\target\fast\onto.exe"
if not exist "%EXE%" (
  echo [onto] Не найден %EXE%
  goto :fail
)

if not exist release mkdir release
copy /y "%EXE%" "release\onto.exe" >nul
if errorlevel 1 (
  echo [onto] Не удалось заменить release\onto.exe: закройте запущенный Onto и повторите.
  goto :fail
)

echo [onto] Готово: release\onto.exe (быстрая сборка, установщик не собирался)
call :maybe_pause %1 %2
exit /b 0

:fail
echo [onto] Сборка не удалась.
call :maybe_pause %1 %2
exit /b 1

:maybe_pause
if /i "%1"=="--no-pause" exit /b 0
if /i "%2"=="--no-pause" exit /b 0
pause
exit /b 0
