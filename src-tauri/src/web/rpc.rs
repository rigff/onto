//! JSON-RPC поверх тех же команд ядра, что и у окна Tauri:
//! POST /api/command/<имя> с аргументами в теле, ответ { "result": ... }
//! или { "error": "..." }. Реестр явный: наружу торчит только перечисленное,
//! а аргументы разбираются в типизированные структуры.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

use super::events::{is_valid_client_id, ws_subscriber_id, PeerAddr};
use super::{json_error, WebState};
use crate::autonomy::{AutonomyControlRequest, AutonomyStartRequest};
use crate::claude::session_process::SessionEventSink;
use crate::claude::session_store;
use crate::directory_browse;
use crate::capabilities;
use crate::local_commands;
use crate::night;
use crate::models::{ImageAttachment, MessageOrigin, SessionStartRequest};
use crate::path_search;
use crate::task_output;
use crate::{model_download, shell_command, voice_models};

/// Идентификатор вкладки браузера, присланный вместе с командой.
const CLIENT_HEADER: &str = "x-onto-client";
/// Хвост лога фонового процесса, как и у окна приложения.
const TASK_OUTPUT_TAIL_BYTES: u64 = 64 * 1024;

/// Ошибка обработки команды: от неверных аргументов до отказа ядра.
enum RpcError {
    BadArguments(String),
    Command(String),
    NotFound(String),
}

impl From<String> for RpcError {
    fn from(message: String) -> Self {
        RpcError::Command(message)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LimitArgs {
    limit: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionIdArgs {
    session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenameArgs {
    session_id: String,
    title: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionHistoryArgs {
    session_id: String,
    #[serde(default)]
    before_offset: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartArgs {
    request: SessionStartRequest,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AutonomyStartArgs {
    request: AutonomyStartRequest,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AutonomyControlArgs {
    request: AutonomyControlRequest,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddTabArgs {
    tab: crate::workspace::WorkspaceTab,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendMessageArgs {
    session_id: String,
    uuid: String,
    text: String,
    #[serde(default)]
    images: Option<Vec<ImageAttachment>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PermissionArgs {
    session_id: String,
    allow: bool,
    #[serde(default)]
    request_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QuestionArgs {
    session_id: String,
    answers: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModeArgs {
    session_id: String,
    mode: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelArgs {
    session_id: String,
    model: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskArgs {
    session_id: String,
    task_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathArgs {
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchArgs {
    cwd: String,
    query: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalCommandsArgs {
    #[serde(default)]
    cwd: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CwdArgs {
    cwd: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NightWriteArgs {
    cwd: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CapabilityReadArgs {
    #[serde(default)]
    cwd: Option<String>,
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CapabilityWriteArgs {
    #[serde(default)]
    cwd: Option<String>,
    path: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShellArgs {
    cwd: String,
    command: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateCommitMessageArgs {
    request: crate::commit_message::CommitMessageRequest,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelCodeArgs {
    code: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefreshArgs {
    #[serde(default)]
    refresh: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DirectoryArgs {
    #[serde(default)]
    path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckpointCreateArgs {
    cwd: String,
    kind: crate::checkpoint::CheckpointKind,
    session_id: String,
    turn_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckpointListArgs {
    cwd: String,
    #[serde(default)]
    session_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckpointTargetArgs {
    cwd: String,
    id: String,
    #[serde(default)]
    scope: Option<crate::checkpoint::RestoreScope>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckpointRestoreArgs {
    cwd: String,
    id: String,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    scope: Option<crate::checkpoint::RestoreScope>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckpointDiffArgs {
    cwd: String,
    from_id: String,
    #[serde(default)]
    to_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckpointFileRestoreArgs {
    cwd: String,
    id: String,
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PushUpdateArgs {
    config: crate::push::PushConfig,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PushSendArgs {
    event: crate::push::PushEvent,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryReadArgs {
    target: crate::project_memory::MemoryTarget,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryWriteArgs {
    target: crate::project_memory::MemoryTarget,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchHistoryArgs {
    query: String,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    since_ms: Option<i64>,
    #[serde(default)]
    limit: Option<usize>,
}

/// Точка входа: разбирает имя команды и упаковывает ответ.
pub async fn handle(
    State(state): State<WebState>,
    Path(name): Path<String>,
    ConnectInfo(PeerAddr(peer)): ConnectInfo<PeerAddr>,
    headers: HeaderMap,
    Json(args): Json<Value>,
) -> Response {
    match dispatch(&state, &name, &headers, peer, args).await {
        Ok(result) => Json(json!({ "result": result })).into_response(),
        Err(RpcError::BadArguments(message)) => json_error(StatusCode::BAD_REQUEST, &message),
        Err(RpcError::Command(message)) => json_error(StatusCode::UNPROCESSABLE_ENTITY, &message),
        Err(RpcError::NotFound(message)) => json_error(StatusCode::NOT_FOUND, &message),
    }
}

async fn dispatch(
    state: &WebState,
    name: &str,
    headers: &HeaderMap,
    peer: SocketAddr,
    args: Value,
) -> Result<Value, RpcError> {
    let ctx = Arc::clone(&state.ctx);
    match name {
        "list_sessions" => {
            let args: LimitArgs = parse_args(args)?;
            let limit = args.limit;
            to_json(blocking(move || session_store::list_sessions(limit)).await?)
        }
        "session_history" => {
            let args: SessionHistoryArgs = parse_args(args)?;
            let session_id = args.session_id;
            let before_offset = args.before_offset;
            let origins = Arc::clone(&ctx.origins);
            to_json(
                blocking(move || session_store::session_history(&session_id, &origins, before_offset))
                    .await?,
            )
        }
        "delete_session" => {
            let args: SessionIdArgs = parse_args(args)?;
            let session_id = args.session_id;
            // Живой процесс мог остаться без подписчиков: гасим перед удалением.
            ctx.manager.stop_process(&session_id);
            to_json(blocking(move || session_store::delete_session(&session_id)).await?)
        }
        "rename_session" => {
            let args: RenameArgs = parse_args(args)?;
            ctx.rename_session(&args.session_id, &args.title)?;
            to_json(())
        }
        "start_session" => {
            let args: StartArgs = parse_args(args)?;
            // События сессии уходят в WebSocket этой вкладки: он должен быть
            // уже подключен (фронтенд дожидается соединения перед вызовом).
            let client = client_id(headers)?;
            let sink: Arc<dyn SessionEventSink> = match state.ws_clients.sink(&client) {
                Some(sink) => sink,
                None => return Err(RpcError::Command("Нет соединения с сервером".to_string())),
            };
            let request = args.request;
            ctx.manager.start(
                &request.session_id,
                &request.cwd,
                request.resume,
                request.model.as_deref(),
                request.allow_bypass_permissions,
                request.autonomy_guard,
                &request.disabled_mcp_servers,
                &request.allowed_mcp_servers,
                ws_subscriber_id(&client),
                sink,
            )?;
            to_json(())
        }
        "stop_session" => {
            let args: SessionIdArgs = parse_args(args)?;
            let client = client_id(headers)?;
            ctx.manager.stop(&args.session_id, &ws_subscriber_id(&client))?;
            to_json(())
        }
        "watch_session" => {
            let args: SessionIdArgs = parse_args(args)?;
            // Вкладка слушает сессию, даже пока процесса нет: его может
            // запустить другое устройство, и события придут сюда.
            let client = client_id(headers)?;
            let sink: Arc<dyn SessionEventSink> = match state.ws_clients.sink(&client) {
                Some(sink) => sink,
                None => return Err(RpcError::Command("Нет соединения с сервером".to_string())),
            };
            ctx.manager.watch(&args.session_id, ws_subscriber_id(&client), sink);
            to_json(())
        }
        "unwatch_session" => {
            let args: SessionIdArgs = parse_args(args)?;
            // Вкладка закрыта на этом устройстве: отписываемся от событий,
            // не останавливая сессию на хосте.
            let client = client_id(headers)?;
            ctx.manager.unwatch(&args.session_id, &ws_subscriber_id(&client));
            to_json(())
        }
        // Рабочее пространство хранит хост, но новая сессия с телефона тоже
        // добавляет свою вкладку, иначе основная машина ее не увидит.
        "workspace_tabs" => to_json(ctx.workspace.snapshot()),
        "workspace_add_tab" => {
            let args: AddTabArgs = parse_args(args)?;
            to_json(ctx.workspace.add(args.tab)?)
        }
        "live_sessions" => to_json(ctx.manager.live_sessions()),
        "autonomy_state" => to_json(ctx.autonomy.snapshot()),
        "autonomy_start" => {
            let args: AutonomyStartArgs = parse_args(args)?;
            to_json(ctx.autonomy.start(args.request)?)
        }
        "autonomy_control" => {
            let args: AutonomyControlArgs = parse_args(args)?;
            ctx.autonomy.control(args.request)?;
            to_json(())
        }
        "remote_clients" => to_json(ctx.remote_clients.snapshot()),
        "send_user_message" => {
            let args: SendMessageArgs = parse_args(args)?;
            // Сообщение пришло из браузера: запоминаем устройство, чтобы
            // лента и история пометили его как удаленное.
            let origin = remote_message_origin(state, headers, peer);
            ctx.manager.send_message(
                &args.session_id,
                &args.uuid,
                &args.text,
                &args.images.unwrap_or_default(),
                Some(origin),
            )?;
            to_json(())
        }
        "answer_permission" => {
            let args: PermissionArgs = parse_args(args)?;
            ctx.manager
                .answer_permission(&args.session_id, args.allow, args.request_id.as_deref())?;
            to_json(())
        }
        "answer_user_question" => {
            let args: QuestionArgs = parse_args(args)?;
            ctx.manager.answer_question(&args.session_id, args.answers)?;
            to_json(())
        }
        "interrupt_session" => {
            let args: SessionIdArgs = parse_args(args)?;
            ctx.manager.interrupt(&args.session_id)?;
            to_json(())
        }
        "set_permission_mode" => {
            let args: ModeArgs = parse_args(args)?;
            ctx.manager.set_permission_mode(&args.session_id, &args.mode)?;
            to_json(())
        }
        "set_model" => {
            let args: ModelArgs = parse_args(args)?;
            ctx.manager.set_model(&args.session_id, &args.model)?;
            to_json(())
        }
        "stop_background_task" => {
            let args: TaskArgs = parse_args(args)?;
            ctx.manager.stop_task(&args.session_id, &args.task_id)?;
            to_json(())
        }
        "read_task_output" => {
            let args: PathArgs = parse_args(args)?;
            let path = args.path;
            to_json(blocking(move || task_output::read_tail(&path, TASK_OUTPUT_TAIL_BYTES)).await?)
        }
        "list_local_commands" => {
            let args: LocalCommandsArgs = parse_args(args)?;
            let cwd = args.cwd;
            to_json(blocking(move || Ok(local_commands::list_local_commands(cwd.as_deref()))).await?)
        }
        "night_queue_read" => {
            let args: CwdArgs = parse_args(args)?;
            let cwd = args.cwd;
            to_json(blocking(move || night::read_queue(&cwd)).await?)
        }
        "night_queue_write" => {
            let args: NightWriteArgs = parse_args(args)?;
            let cwd = args.cwd;
            let text = args.text;
            to_json(blocking(move || night::write_queue(&cwd, &text)).await?)
        }
        "capabilities_list" => {
            let args: LocalCommandsArgs = parse_args(args)?;
            let cwd = args.cwd;
            to_json(blocking(move || Ok(capabilities::list_capabilities(cwd.as_deref()))).await?)
        }
        "capability_file_read" => {
            let args: CapabilityReadArgs = parse_args(args)?;
            let cwd = args.cwd;
            let path = args.path;
            to_json(blocking(move || capabilities::read_capability_file(cwd.as_deref(), &path)).await?)
        }
        "capability_file_write" => {
            let args: CapabilityWriteArgs = parse_args(args)?;
            let cwd = args.cwd;
            let path = args.path;
            let content = args.content;
            to_json(blocking(move || capabilities::write_capability_file(cwd.as_deref(), &path, &content)).await?)
        }
        "search_paths" => {
            let args: SearchArgs = parse_args(args)?;
            to_json(blocking(move || path_search::search_paths(&args.cwd, &args.query)).await?)
        }
        "home_dir" => to_json(
            session_store::home_dir()
                .map(|path| path.to_string_lossy().to_string())
                .ok_or("Не удалось определить домашний каталог".to_string())?,
        ),
        "folder_exists" => {
            let args: PathArgs = parse_args(args)?;
            let trimmed = args.path.trim().to_string();
            to_json(!trimmed.is_empty() && std::path::Path::new(&trimmed).is_dir())
        }
        "list_directories" => {
            let args: DirectoryArgs = parse_args(args)?;
            to_json(directory_browse::list_directories(args.path).await?)
        }
        "app_version" => to_json(crate::commands::app_version()),
        "run_shell_command" => {
            let args: ShellArgs = parse_args(args)?;
            to_json(shell_command::run_shell_command(args.cwd, args.command).await?)
        }
        "generate_commit_message" => {
            let args: GenerateCommitMessageArgs = parse_args(args)?;
            let request = args.request;
            // В веб-клиенте канала нет: отдаем сообщение целиком после генерации.
            to_json(blocking(move || crate::commit_message::generate(&request, |_| {})).await?)
        }
        "checkpoint_create" => {
            let args: CheckpointCreateArgs = parse_args(args)?;
            let data_dir = ctx.data_dir.clone();
            to_json(
                blocking(move || {
                    crate::checkpoint::create_checkpoint(
                        &data_dir,
                        &args.cwd,
                        args.kind,
                        &args.session_id,
                        &args.turn_id,
                    )
                })
                .await?,
            )
        }
        "checkpoint_list" => {
            let args: CheckpointListArgs = parse_args(args)?;
            let data_dir = ctx.data_dir.clone();
            to_json(
                blocking(move || {
                    crate::checkpoint::list_checkpoints(
                        &data_dir,
                        &args.cwd,
                        args.session_id.as_deref(),
                    )
                })
                .await?,
            )
        }
        "checkpoint_restore_plan" => {
            let args: CheckpointTargetArgs = parse_args(args)?;
            let data_dir = ctx.data_dir.clone();
            let scope = args.scope.unwrap_or_default();
            to_json(
                blocking(move || {
                    crate::checkpoint::restore_plan(&data_dir, &args.cwd, &args.id, scope)
                })
                .await?,
            )
        }
        "checkpoint_restore" => {
            let args: CheckpointRestoreArgs = parse_args(args)?;
            let data_dir = ctx.data_dir.clone();
            let scope = args.scope.unwrap_or_default();
            to_json(
                blocking(move || {
                    crate::checkpoint::restore_checkpoint(
                        &data_dir,
                        &args.cwd,
                        &args.id,
                        args.force,
                        scope,
                    )
                })
                .await?,
            )
        }
        "checkpoint_diff" => {
            let args: CheckpointDiffArgs = parse_args(args)?;
            let data_dir = ctx.data_dir.clone();
            to_json(
                blocking(move || {
                    crate::checkpoint::diff_checkpoints(
                        &data_dir,
                        &args.cwd,
                        &args.from_id,
                        args.to_id.as_deref(),
                    )
                })
                .await?,
            )
        }
        "checkpoint_restore_file" => {
            let args: CheckpointFileRestoreArgs = parse_args(args)?;
            let data_dir = ctx.data_dir.clone();
            to_json(
                blocking(move || {
                    crate::checkpoint::restore_checkpoint_file(
                        &data_dir,
                        &args.cwd,
                        &args.id,
                        &args.path,
                    )
                })
                .await?,
            )
        }
        "push_config" => to_json(ctx.pushes.snapshot()),
        "push_update_config" => {
            let args: PushUpdateArgs = parse_args(args)?;
            to_json(ctx.pushes.update(args.config)?)
        }
        "push_send" => {
            let args: PushSendArgs = parse_args(args)?;
            let mut event = args.event;
            let base = crate::push::web_base_url(&ctx.data_dir);
            crate::push::attach_quick_actions(&mut event, base.as_deref(), &ctx.quick_actions);
            to_json(crate::push::send_event(&ctx.pushes, event).await?)
        }
        "push_test" => {
            crate::push::send_test(&ctx.pushes).await?;
            to_json(true)
        }
        "memory_read" => {
            let args: MemoryReadArgs = parse_args(args)?;
            to_json(
                blocking(move || crate::project_memory::read_memory(&args.target)).await?,
            )
        }
        "memory_write" => {
            let args: MemoryWriteArgs = parse_args(args)?;
            to_json(
                blocking(move || crate::project_memory::write_memory(&args.target, &args.content))
                    .await?,
            )
        }
        "search_history" => {
            let args: SearchHistoryArgs = parse_args(args)?;
            let search = Arc::clone(&ctx.search);
            to_json(
                blocking(move || {
                    search.search(crate::history_search::SearchParams {
                        query: args.query,
                        cwd: args.cwd,
                        since_ms: args.since_ms,
                        limit: args.limit,
                    })
                })
                .await?,
            )
        }
        "voice_model_status" => to_json(model_download::status(ctx).await?),
        "voice_models_catalog" => {
            let args: RefreshArgs = parse_args(args)?;
            to_json(voice_models::voice_models_catalog(args.refresh).await?)
        }
        "download_voice_model" => {
            let args: ModelCodeArgs = parse_args(args)?;
            to_json(model_download::download(ctx, args.code).await?)
        }
        "delete_voice_model" => {
            let args: ModelCodeArgs = parse_args(args)?;
            to_json(model_download::delete(ctx, args.code).await?)
        }
        _ => Err(RpcError::NotFound(format!("Неизвестная команда: {name}"))),
    }
}

/// Происхождение сообщения из веба: адрес и браузер подключенного клиента.
/// Зарегистрированный WebSocket-клиент точнее (знает ip за прокси); если его
/// нет, берем адрес соединения и заголовки запроса.
fn remote_message_origin(state: &WebState, headers: &HeaderMap, peer: SocketAddr) -> MessageOrigin {
    let client = headers
        .get(CLIENT_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|client| state.ctx.remote_clients.get(client));
    if let Some(client) = client {
        return MessageOrigin { ip: client.ip, user_agent: client.user_agent };
    }
    let forwarded = headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|list| list.split(',').next())
        .map(str::trim)
        .filter(|ip| !ip.is_empty())
        .map(str::to_string);
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    MessageOrigin {
        ip: forwarded.unwrap_or_else(|| peer.ip().to_string()),
        user_agent,
    }
}

/// Идентификатор вкладки из заголовка; заголовок ставит транспорт фронтенда.
fn client_id(headers: &HeaderMap) -> Result<String, RpcError> {
    let value = headers
        .get(CLIENT_HEADER)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    if !is_valid_client_id(value) {
        return Err(RpcError::Command("Нет идентификатора клиента".to_string()));
    }
    Ok(value.to_string())
}

fn parse_args<T: DeserializeOwned>(args: Value) -> Result<T, RpcError> {
    serde_json::from_value(args)
        .map_err(|error| RpcError::BadArguments(format!("Неверные аргументы команды: {error}")))
}

/// Дисковые команды уходят в пул блокирующих потоков, как и в окне Tauri.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, RpcError> {
    match tauri::async_runtime::spawn_blocking(work).await {
        Ok(result) => result.map_err(RpcError::Command),
        Err(error) => Err(RpcError::Command(error.to_string())),
    }
}

fn to_json(value: impl serde::Serialize) -> Result<Value, RpcError> {
    serde_json::to_value(value).map_err(|error| RpcError::Command(error.to_string()))
}
