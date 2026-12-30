//! Команды Tauri: тонкая прослойка между окном приложения и модулями ядра.
//! Общую логику те же модули отдают веб-серверу (web/rpc.rs), поэтому здесь
//! только разбор параметров окна и вызов ядра.

use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::State;

use crate::autonomy::{AutonomyControlRequest, AutonomyStartRequest, AutonomyState};
use crate::claude::session_process::ChannelEventSink;
use crate::claude::session_store;
use crate::context::AppContext;
use crate::capabilities::{self, Capabilities};
use crate::night::{self, NightQueue};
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
        request.autonomy_guard,
        &request.disabled_mcp_servers,
        &request.allowed_mcp_servers,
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
/// Состояние автопилота всех сессий (окно и веб-клиенты видят одно и то же).
#[tauri::command]
pub fn autonomy_state(ctx: State<'_, Arc<AppContext>>) -> Vec<AutonomyState> {
    ctx.autonomy.snapshot()
}

/// Запуск автопилота для сессии: фронтенд уже поднял процесс с нужными флагами.
#[tauri::command]
pub fn autonomy_start(
    ctx: State<'_, Arc<AppContext>>,
    request: AutonomyStartRequest,
) -> Result<AutonomyState, String> {
    ctx.autonomy.start(request)
}

/// Управление автопилотом: pause | resume | stop | extend.
#[tauri::command]
pub fn autonomy_control(
    ctx: State<'_, Arc<AppContext>>,
    request: AutonomyControlRequest,
) -> Result<(), String> {
    ctx.autonomy.control(request)
}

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
    request_id: Option<String>,
) -> Result<(), String> {
    ctx.manager.answer_permission(&session_id, allow, request_id.as_deref())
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

/// MCP-серверы, скиллы, команды и подагенты проекта и пользователя.
#[tauri::command]
pub async fn capabilities_list(cwd: Option<String>) -> Result<Capabilities, String> {
    tauri::async_runtime::spawn_blocking(move || capabilities::list_capabilities(cwd.as_deref()))
        .await
        .map_err(|error| error.to_string())
}

/// Текст файла возможности (команды, скилла, подагента) для редактора.
#[tauri::command]
pub async fn capability_file_read(cwd: Option<String>, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || capabilities::read_capability_file(cwd.as_deref(), &path))
        .await
        .map_err(|error| error.to_string())?
}

/// Сохраняет правки редактора в файл возможности.
#[tauri::command]
pub async fn capability_file_write(
    cwd: Option<String>,
    path: String,
    content: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || capabilities::write_capability_file(cwd.as_deref(), &path, &content))
        .await
        .map_err(|error| error.to_string())?
}

/// Очередь ночной смены (B10): чек-лист `.onto-night.md` в папке сессии.
#[tauri::command]
pub async fn night_queue_read(cwd: String) -> Result<NightQueue, String> {
    tauri::async_runtime::spawn_blocking(move || night::read_queue(&cwd))
        .await
        .map_err(|error| error.to_string())?
}

/// Сохраняет markdown очереди ночной смены в папку сессии.
#[tauri::command]
pub async fn night_queue_write(cwd: String, text: String) -> Result<NightQueue, String> {
    tauri::async_runtime::spawn_blocking(move || night::write_queue(&cwd, &text))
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

/// Есть ли каталог на диске: сессия удаленной папки остается только историей.
#[tauri::command]
pub fn folder_exists(path: String) -> bool {
    let trimmed = path.trim();
    !trimmed.is_empty() && std::path::Path::new(trimmed).is_dir()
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

/// Сообщение коммита от модели: дельты и токены идут в канал окна.
#[tauri::command]
pub async fn generate_commit_message(
    request: crate::commit_message::CommitMessageRequest,
    stream: Channel<crate::commit_message::CommitMessageEvent>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::commit_message::generate(&request, |event| {
            let _ = stream.send(event);
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Точки отката: снимок папки сессии на границе хода; общая логика с веб-API.
#[tauri::command]
pub async fn checkpoint_create(
    ctx: State<'_, Arc<AppContext>>,
    cwd: String,
    kind: crate::checkpoint::CheckpointKind,
    session_id: String,
    turn_id: String,
) -> Result<crate::checkpoint::CheckpointInfo, String> {
    let data_dir = ctx.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::checkpoint::create_checkpoint(&data_dir, &cwd, kind, &session_id, &turn_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Список точек отката папки (по желанию - только одной сессии).
#[tauri::command]
pub async fn checkpoint_list(
    ctx: State<'_, Arc<AppContext>>,
    cwd: String,
    session_id: Option<String>,
) -> Result<Vec<crate::checkpoint::CheckpointInfo>, String> {
    let data_dir = ctx.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::checkpoint::list_checkpoints(&data_dir, &cwd, session_id.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// План отката к снимку: какие файлы вернутся или удалятся и конфликты.
/// scope - весь каталог к снимку или только файлы этого хода.
#[tauri::command]
pub async fn checkpoint_restore_plan(
    ctx: State<'_, Arc<AppContext>>,
    cwd: String,
    id: String,
    scope: Option<crate::checkpoint::RestoreScope>,
) -> Result<crate::checkpoint::RestorePlan, String> {
    let data_dir = ctx.data_dir.clone();
    let scope = scope.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        crate::checkpoint::restore_plan(&data_dir, &cwd, &id, scope)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Возвращает файлы папки к снимку; поздние правки - только с force.
#[tauri::command]
pub async fn checkpoint_restore(
    ctx: State<'_, Arc<AppContext>>,
    cwd: String,
    id: String,
    force: bool,
    scope: Option<crate::checkpoint::RestoreScope>,
) -> Result<crate::checkpoint::RestoreOutcome, String> {
    let data_dir = ctx.data_dir.clone();
    let scope = scope.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        crate::checkpoint::restore_checkpoint(&data_dir, &cwd, &id, force, scope)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Сводный diff от снимка к снимку или к текущему состоянию папки.
#[tauri::command]
pub async fn checkpoint_diff(
    ctx: State<'_, Arc<AppContext>>,
    cwd: String,
    from_id: String,
    to_id: Option<String>,
) -> Result<crate::checkpoint::ChangesSummary, String> {
    let data_dir = ctx.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::checkpoint::diff_checkpoints(&data_dir, &cwd, &from_id, to_id.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Откат одного файла к снимку; остальные файлы не трогаются.
#[tauri::command]
pub async fn checkpoint_restore_file(
    ctx: State<'_, Arc<AppContext>>,
    cwd: String,
    id: String,
    path: String,
) -> Result<crate::checkpoint::FileRestoreOutcome, String> {
    let data_dir = ctx.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::checkpoint::restore_checkpoint_file(&data_dir, &cwd, &id, &path)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Настройки пушей на телефон (ntfy): адрес, тема и что пушить.
#[tauri::command]
pub fn push_config(ctx: State<'_, Arc<AppContext>>) -> crate::push::PushConfig {
    ctx.pushes.snapshot()
}

/// Обновляет настройки пушей; неверный адрес или тема возвращаются ошибкой.
#[tauri::command]
pub fn push_update_config(
    ctx: State<'_, Arc<AppContext>>,
    config: crate::push::PushConfig,
) -> Result<crate::push::PushConfig, String> {
    ctx.pushes.update(config)
}

/// Отправляет пуш о событии, если оно включено в настройках.
#[tauri::command]
pub async fn push_send(
    ctx: State<'_, Arc<AppContext>>,
    mut event: crate::push::PushEvent,
) -> Result<bool, String> {
    let manager = Arc::clone(&ctx.pushes);
    // Веб-доступ включен: телефон получит клик в приложение и, для запроса
    // разрешения, одноразовые кнопки «Разрешить»/«Отклонить».
    let base = crate::push::web_base_url(&ctx.data_dir);
    crate::push::attach_quick_actions(&mut event, base.as_deref(), &ctx.quick_actions);
    crate::push::send_event(&manager, event).await
}

/// Тестовый пуш на настроенный адрес и тему.
#[tauri::command]
pub async fn push_test(ctx: State<'_, Arc<AppContext>>) -> Result<(), String> {
    let manager = Arc::clone(&ctx.pushes);
    crate::push::send_test(&manager).await
}

/// Поиск по всей истории сессий (включая закрытые): локальный индекс.
#[tauri::command]
pub async fn search_history(
    ctx: State<'_, Arc<AppContext>>,
    query: String,
    cwd: Option<String>,
    since_ms: Option<i64>,
    limit: Option<usize>,
) -> Result<crate::history_search::SearchResponse, String> {
    let search = Arc::clone(&ctx.search);
    tauri::async_runtime::spawn_blocking(move || {
        search.search(crate::history_search::SearchParams {
            query,
            cwd,
            since_ms,
            limit,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Память проекта: чтение CLAUDE.md / AGENTS.md и глобального CLAUDE.md.
#[tauri::command]
pub async fn memory_read(
    target: crate::project_memory::MemoryTarget,
) -> Result<crate::project_memory::MemoryFile, String> {
    tauri::async_runtime::spawn_blocking(move || crate::project_memory::read_memory(&target))
        .await
        .map_err(|error| error.to_string())?
}

/// Память проекта: сохранение CLAUDE.md / AGENTS.md.
#[tauri::command]
pub async fn memory_write(
    target: crate::project_memory::MemoryTarget,
    content: String,
) -> Result<crate::project_memory::MemoryFile, String> {
    tauri::async_runtime::spawn_blocking(move || crate::project_memory::write_memory(&target, &content))
        .await
        .map_err(|error| error.to_string())?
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
