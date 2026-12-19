//! Команды Tauri: тонкая прослойка между фронтендом и модулями ядра.

use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use crate::claude::{session_process::SessionProcessManager, session_store};
use crate::local_commands::{self, LocalCommand};
use crate::models::{
    ImageAttachment, LiveSessionInfo, SessionEvent, SessionHistory, SessionMeta, SessionStartRequest,
};
use crate::path_search;
use crate::task_output;

// Команды, читающие диск (список сессий, история, скан команд, логи, картинки),
// уходят в отдельный поток: синхронная команда выполняется на главном потоке
// и на больших транскриптах подвешивала бы окно.

#[tauri::command]
pub async fn list_sessions(limit: usize) -> Result<Vec<SessionMeta>, String> {
    tauri::async_runtime::spawn_blocking(move || session_store::list_sessions(limit))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn session_history(session_id: String) -> Result<SessionHistory, String> {
    tauri::async_runtime::spawn_blocking(move || session_store::session_history(&session_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_session(session_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || session_store::delete_session(&session_id))
        .await
        .map_err(|error| error.to_string())?
}

/// Читает изображение с диска как data URL: файл выбран нативным диалогом.
#[tauri::command]
pub async fn read_image_data_url(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_image_data_url_blocking(&path))
        .await
        .map_err(|error| error.to_string())?
}

fn read_image_data_url_blocking(path: &str) -> Result<String, String> {
    let file_path = std::path::Path::new(path);
    let extension = file_path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_lowercase();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        _ => return Err("Неподдерживаемый формат изображения".to_string()),
    };
    let bytes = std::fs::read(file_path).map_err(|error| format!("Не удалось прочитать файл: {error}"))?;
    use base64::Engine;
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[tauri::command]
pub fn start_session(
    app: AppHandle,
    state: State<'_, SessionProcessManager>,
    request: SessionStartRequest,
    events: Channel<SessionEvent>,
) -> Result<(), String> {
    state.start(
        &app,
        &request.session_id,
        &request.cwd,
        request.resume,
        request.model.as_deref(),
        request.allow_bypass_permissions,
        events,
    )
}

#[tauri::command]
pub fn stop_session(state: State<'_, SessionProcessManager>, session_id: String) -> Result<(), String> {
    state.stop(&session_id)
}

/// Живые процессы сессий: после перезагрузки окна фронтенд возвращает
/// вкладкам статус "идет ответ" и снова слушает их события.
#[tauri::command]
pub fn live_sessions(state: State<'_, SessionProcessManager>) -> Vec<LiveSessionInfo> {
    state.live_sessions()
}

#[tauri::command]
pub fn send_user_message(
    state: State<'_, SessionProcessManager>,
    session_id: String,
    uuid: String,
    text: String,
    images: Option<Vec<ImageAttachment>>,
) -> Result<(), String> {
    state.send_message(&session_id, &uuid, &text, &images.unwrap_or_default())
}

#[tauri::command]
pub fn answer_permission(
    state: State<'_, SessionProcessManager>,
    session_id: String,
    allow: bool,
) -> Result<(), String> {
    state.answer_permission(&session_id, allow)
}

#[tauri::command]
pub fn answer_user_question(
    state: State<'_, SessionProcessManager>,
    session_id: String,
    answers: serde_json::Value,
) -> Result<(), String> {
    state.answer_question(&session_id, answers)
}

#[tauri::command]
pub fn interrupt_session(state: State<'_, SessionProcessManager>, session_id: String) -> Result<(), String> {
    state.interrupt(&session_id)
}

#[tauri::command]
pub fn set_permission_mode(
    state: State<'_, SessionProcessManager>,
    session_id: String,
    mode: String,
) -> Result<(), String> {
    state.set_permission_mode(&session_id, &mode)
}

#[tauri::command]
pub fn set_model(
    state: State<'_, SessionProcessManager>,
    session_id: String,
    model: String,
) -> Result<(), String> {
    state.set_model(&session_id, &model)
}

/// Останавливает фоновый процесс задачи через control-запрос stop_task.
#[tauri::command]
pub fn stop_background_task(
    state: State<'_, SessionProcessManager>,
    session_id: String,
    task_id: String,
) -> Result<(), String> {
    state.stop_task(&session_id, &task_id)
}

/// Хвост лог-файла фонового процесса (последние 64 КБ).
#[tauri::command]
pub async fn read_task_output(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || task_output::read_tail(&path, 64 * 1024))
        .await
        .map_err(|error| error.to_string())?
}

/// Локальные скиллы и команды из ~/.claude и .claude проекта: подсказки до старта процесса.
#[tauri::command]
pub async fn list_local_commands(cwd: Option<String>) -> Result<Vec<LocalCommand>, String> {
    tauri::async_runtime::spawn_blocking(move || local_commands::list_local_commands(cwd.as_deref()))
        .await
        .map_err(|error| error.to_string())
}

/// Поиск файлов проекта для @-подсказок; обход каталога - в отдельном потоке.
#[tauri::command]
pub async fn search_paths(cwd: String, query: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || path_search::search_paths(&cwd, &query))
        .await
        .map_err(|error| error.to_string())?
}

/// Домашний каталог пользователя: запасной cwd для сессий без каталога.
#[tauri::command]
pub fn home_dir() -> Result<String, String> {
    session_store::home_dir()
        .map(|path| path.to_string_lossy().to_string())
        .ok_or_else(|| "Не удалось определить домашний каталог".to_string())
}
