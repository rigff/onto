//! Команды Tauri: тонкая прослойка между окном приложения и модулями ядра.
//! Общую логику те же модули отдают веб-серверу (web/rpc.rs), поэтому здесь
//! только разбор параметров окна и вызов ядра.

use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::State;

use crate::claude::session_process::ChannelEventSink;
use crate::claude::session_store;
use crate::context::AppContext;
use crate::local_commands::{self, LocalCommand};
use crate::models::{
    ImageAttachment, LiveSessionInfo, SessionEvent, SessionHistory, SessionMeta, SessionStartRequest,
};
use crate::path_search;
use crate::task_output;
use crate::workspace::WorkspaceTab;

// Команды, читающие диск (список сессий, история, скан команд, логи, картинки),
// уходят в отдельный поток: синхронная команда выполняется на главном потоке
// и на больших транскриптах подвешивала бы окно.

#[tauri::command]
pub async fn list_sessions(limit: usize) -> Result<Vec<SessionMeta>, String> {
    tauri::async_runtime::spawn_blocking(move || session_store::list_sessions(limit))
        .await
        .map_err(|error| error.to_string())?
}

/// Ручное имя сессии с любого устройства через механизм Claude Code.
#[tauri::command]
pub fn rename_session(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    title: String,
) -> Result<(), String> {
    ctx.rename_session(&session_id, &title)
}

#[tauri::command]
pub async fn session_history(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    before_offset: Option<u64>,
) -> Result<SessionHistory, String> {
    let origins = Arc::clone(&ctx.origins);
    tauri::async_runtime::spawn_blocking(move || {
        session_store::session_history(&session_id, &origins, before_offset)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_session(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
) -> Result<(), String> {
    // Транскрипт мог остаться у живого процесса (вкладка уже закрыта, но
    // закрытие вкладки сессию не останавливает): гасим его перед удалением.
    ctx.manager.stop_process(&session_id);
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

/// Сохраняет текст экспорта в файл, выбранный в диалоге сохранения.
#[tauri::command]
pub async fn save_text_file(path: String, contents: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::export_file::write_text_file(&path, &contents)
    })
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

/// Подписчик окна приложения: одно окно - один подписчик на все его вкладки.
fn window_subscriber_id(window: &tauri::WebviewWindow) -> String {
    format!("tauri:{}", window.label())
}

#[tauri::command]
pub fn start_session(
    ctx: State<'_, Arc<AppContext>>,
    window: tauri::WebviewWindow,
    request: SessionStartRequest,
    events: Channel<SessionEvent>,
) -> Result<(), String> {
    let sink = Arc::new(ChannelEventSink::new(events));
    ctx.manager.start(
        &request.session_id,
        &request.cwd,
        request.resume,
        request.model.as_deref(),
        request.allow_bypass_permissions,
        window_subscriber_id(&window),
        sink,
    )
}

#[tauri::command]
pub fn stop_session(
    ctx: State<'_, Arc<AppContext>>,
    window: tauri::WebviewWindow,
    session_id: String,
) -> Result<(), String> {
    ctx.manager.stop(&session_id, &window_subscriber_id(&window))
}

/// Вкладка окна слушает события сессии, даже пока процесс не запущен:
/// если сессию запустят с телефона или другого устройства, она оживет и в
/// окне, а не останется серой.
#[tauri::command]
pub fn watch_session(
    ctx: State<'_, Arc<AppContext>>,
    window: tauri::WebviewWindow,
    session_id: String,
    events: Channel<SessionEvent>,
) -> Result<(), String> {
    let sink = Arc::new(ChannelEventSink::new(events));
    ctx.manager.watch(&session_id, window_subscriber_id(&window), sink);
    Ok(())
}

/// Вкладка закрылась: окно отписывается от событий сессии, процесс живет.
#[tauri::command]
pub fn unwatch_session(
    ctx: State<'_, Arc<AppContext>>,
    window: tauri::WebviewWindow,
    session_id: String,
) -> Result<(), String> {
    ctx.manager.unwatch(&session_id, &window_subscriber_id(&window));
    Ok(())
}

/// Общий список закрепленных вкладок: одинаковый у окна и веб-клиентов.
#[tauri::command]
pub fn workspace_tabs(ctx: State<'_, Arc<AppContext>>) -> Vec<WorkspaceTab> {
    ctx.workspace.snapshot()
}

#[tauri::command]
pub fn workspace_add_tab(
    ctx: State<'_, Arc<AppContext>>,
    tab: WorkspaceTab,
) -> Result<Vec<WorkspaceTab>, String> {
    ctx.workspace.add(tab)
}

#[tauri::command]
pub fn workspace_remove_tab(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
) -> Result<Vec<WorkspaceTab>, String> {
    ctx.workspace.remove(&session_id)
}

#[tauri::command]
pub fn workspace_rename_tab(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    title: String,
) -> Result<Vec<WorkspaceTab>, String> {
    ctx.workspace.rename(&session_id, &title)
}

/// Полная замена списка: переезд вкладок окна из старого localStorage.
#[tauri::command]
pub fn workspace_replace_tabs(
    ctx: State<'_, Arc<AppContext>>,
    tabs: Vec<WorkspaceTab>,
) -> Result<Vec<WorkspaceTab>, String> {
    ctx.workspace.replace(tabs)
}

/// Живые процессы сессий: после перезагрузки окна фронтенд возвращает
/// вкладкам статус "идет ответ" и снова слушает их события.
#[tauri::command]
pub fn live_sessions(ctx: State<'_, Arc<AppContext>>) -> Vec<LiveSessionInfo> {
    ctx.manager.live_sessions()
}

#[tauri::command]
pub fn send_user_message(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    uuid: String,
    text: String,
    images: Option<Vec<ImageAttachment>>,
) -> Result<(), String> {
    // Сообщение из окна хоста: метка удаленного устройства не нужна.
    ctx.manager
        .send_message(&session_id, &uuid, &text, &images.unwrap_or_default(), None)
}

/// Удаленные веб-клиенты, подключенные сейчас (для индикатора в окне хоста).
#[tauri::command]
pub fn remote_clients(ctx: State<'_, Arc<AppContext>>) -> Vec<crate::remote_clients::RemoteClient> {
    ctx.remote_clients.snapshot()
}

#[tauri::command]
pub fn answer_permission(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    allow: bool,
) -> Result<(), String> {
    ctx.manager.answer_permission(&session_id, allow)
}

#[tauri::command]
pub fn answer_user_question(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    answers: serde_json::Value,
) -> Result<(), String> {
    ctx.manager.answer_question(&session_id, answers)
}

#[tauri::command]
pub fn interrupt_session(ctx: State<'_, Arc<AppContext>>, session_id: String) -> Result<(), String> {
    ctx.manager.interrupt(&session_id)
}

#[tauri::command]
pub fn set_permission_mode(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    mode: String,
) -> Result<(), String> {
    ctx.manager.set_permission_mode(&session_id, &mode)
}

#[tauri::command]
pub fn set_model(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    model: String,
) -> Result<(), String> {
    ctx.manager.set_model(&session_id, &model)
}

/// Останавливает фоновый процесс задачи через control-запрос stop_task.
#[tauri::command]
pub fn stop_background_task(
    ctx: State<'_, Arc<AppContext>>,
    session_id: String,
    task_id: String,
) -> Result<(), String> {
    ctx.manager.stop_task(&session_id, &task_id)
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

/// Открывает внешнюю ссылку системным браузером (только окно приложения).
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    crate::external_url::open_external_url(url)
}

/// Открывает каталог в системном проводнике (только окно приложения).
#[tauri::command]
pub fn open_in_explorer(path: String) -> Result<(), String> {
    crate::file_manager::open_in_explorer(path)
}

/// Открывает файл приложением по умолчанию (только окно приложения).
#[tauri::command]
pub fn open_file(path: String) -> Result<(), String> {
    crate::external_url::open_local_file(path)
}

/// Кладет выбранные файлы в системный буфер обмена как список файлов.
#[tauri::command]
pub fn copy_files_to_clipboard(
    paths: Vec<String>,
) -> Result<crate::file_clipboard::CopiedFilesResult, String> {
    crate::file_clipboard::copy_files_to_clipboard(paths)
}

/// Выполняет shell-команду из строки ввода с "!"; общая логика с веб-API.
#[tauri::command]
pub async fn run_shell_command(cwd: String, command: String) -> Result<crate::shell_command::ShellCommandResult, String> {
    crate::shell_command::run_shell_command(cwd, command).await
}

/// Каталог голосовых моделей tinyasr; общая логика с веб-API.
#[tauri::command]
pub async fn voice_models_catalog(refresh: bool) -> Result<Vec<crate::voice_models::VoiceModelEntry>, String> {
    crate::voice_models::voice_models_catalog(refresh).await
}

/// Версия приложения из Cargo.toml: общая для окна и веб-клиентов.
#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
