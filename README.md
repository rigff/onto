# Onto

Оболочка-менеджер сессий Claude Code с голосовым вводом. Vue 3 + Tauri 2.

## Возможности

- Список последних сессий Claude Code из `~/.claude/projects` (сайдбар слева)
- Открытые сессии как вкладки, как табы в браузере; вкладки восстанавливаются при запуске
- Чат со стримингом ответов, markdown, карточками вызовов инструментов
- Запросы разрешений (bash, правка файлов) показываются в чате кнопками Разрешить/Отклонить
- Голосовой ввод: запись с микрофона распознается на устройстве моделью
  [tinyasr](https://github.com/dkaraush/tinyasr) (та же модель, что Telegram
  использует для расшифровки голосовых с ноября 2026)

## Запуск

```bash
npm install
npm run tauri:dev
```

## Сборка

- **Windows**: запустите `build.bat` (двойным кликом или из консоли): скрипт поставит
  зависимости при необходимости, выполнит `tauri build` и положит готовый
  `onto.exe` и установщик NSIS в папку `release/`.
- **macOS**: нужны Xcode Command Line Tools, Rust (rustup), Node.js и установленный,
  залогиненный `claude` CLI. Запустите `bash build.sh`: скрипт выполнит `npm ci`,
  `tauri build` и положит `Onto.app` и dmg в `release/`. Настройки macOS-сборки
  (таргеты, иконка icns, минимальная версия 12.0) лежат в
  `src-tauri/tauri.macos.conf.json`, разрешение на микрофон - в `src-tauri/Info.plist`.

## Как устроено

- **Бэкенд (src-tauri)** спавнит по процессу `claude` на вкладку
  (`-p --input-format stream-json --output-format stream-json
  --permission-prompt-tool stdio`), события уходят во фронтенд через
  `session-event`. Протокол control_request/control_response повторяет кадры
  официального Agent SDK.
- **Распознавание речи** работает в WebView: микрофон ресемплится ворклетом
  в 16 кГц моно, `public/vendor/tinyasr.wasm` инстанцируется напрямую без
  эмскриптеновского клея. Модели `en-ru-uk.tzf` и `silero_vad.onnx`
  скачиваются один раз с Hugging Face (`TelegramMessenger/TinyASR`) в
  app_data/models.
- **Сборка** закреплена на Rust 1.99.0 (`src-tauri/rust-toolchain.toml`) для обеих
  платформ; на Windows используется MSVC-тулчейн, потому что gnu из msys64 сломан
  (cc1 не запускается). Платформенные ветки запуска и остановки `claude` собраны в
  `src-tauri/src/claude/process.rs`.

## Лицензии стороннего кода

- tinyasr и модели: GPL-3.0-or-later (для личного использования ограничений нет)
- Silero VAD: MIT
- Модели обучены в основном на YODAS v3 (CC BY 3.0)

## Утилиты

- `node scripts/test-asr.mjs` - дымовой тест конвейера распознавания без приложения
- `node scripts/make-icons.mjs` - перегенерация иконок (PNG, icon.ico, icon.icns)
- `node scripts/inspect-wasm.mjs` - печать import/export-таблиц wasm
