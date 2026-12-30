/// Общий замок тестов, меняющих переменные окружения (CLAUDE_CONFIG_DIR):
/// env один на процесс, а тестовые модули идут параллельно.
#[cfg(test)]
pub(crate) mod test_env {
    use std::sync::Mutex;
    pub(crate) static ENV_LOCK: Mutex<()> = Mutex::new(());
}

mod autonomy;
mod capabilities;
mod checkpoint;
mod claude;
mod commands;
mod commit_message;
mod context;
mod directory_browse;
mod export_file;
mod external_url;
mod file_clipboard;
mod file_manager;
mod history_search;
mod local_commands;
mod message_origins;
mod model_download;
mod models;
mod night;
mod path_search;
mod project_memory;
mod push;
mod quick_actions;
mod remote_clients;
mod session_titles;
mod shell_command;
mod task_output;
mod voice_models;
mod web;
mod workspace;

use std::sync::Arc;

use autonomy::{AutonomySink, AutonomyState};
use context::AppContext;
use remote_clients::{RemoteClient, RemoteClientsSink};
use session_titles::{SessionTitleChange, SessionTitlesSink};
use tauri::{Emitter, Manager};
use web::WebAccess;
use workspace::{WorkspaceSink, WorkspaceTab};

/// Изменения автопилота уходят окну приложения событием.
struct TauriAutonomySink {
    app: tauri::AppHandle,
}

impl AutonomySink for TauriAutonomySink {
    fn state_changed(&self, states: &[AutonomyState]) {
        let _ = self.app.emit("autonomy-state", states.to_vec());
    }
}

/// Изменения общего списка вкладок уходят окну приложения событием.
struct TauriWorkspaceSink {
    app: tauri::AppHandle,
}

impl WorkspaceSink for TauriWorkspaceSink {
    fn tabs_changed(&self, tabs: &[WorkspaceTab]) {
        let _ = self.app.emit("workspace-tabs", tabs.to_vec());
    }
}

/// Изменения общих имен сессий уходят окну приложения событием.
struct TauriSessionTitlesSink {
    app: tauri::AppHandle,
}

impl SessionTitlesSink for TauriSessionTitlesSink {
    fn titles_changed(&self, change: &SessionTitleChange) {
        let _ = self.app.emit("session-title-changed", change.clone());
    }
}

/// Список удаленных подключений уходит окну приложения событием.
struct TauriRemoteClientsSink {
    app: tauri::AppHandle,
}

impl RemoteClientsSink for TauriRemoteClientsSink {
    fn clients_changed(&self, clients: &[RemoteClient]) {
        let _ = self.app.emit("remote-clients", clients.to_vec());
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| format!("Не удалось определить каталог данных: {error}"))?;
            let ctx = Arc::new(AppContext::new(data_dir));
            // Директория моделей создается заранее, чтобы не будить файловую
            // систему при первом использовании голоса.
            let _ = ctx.models_dir();
            ctx.workspace
                .subscribe(Arc::new(TauriWorkspaceSink { app: app.handle().clone() }));
            ctx.titles
                .subscribe(Arc::new(TauriSessionTitlesSink { app: app.handle().clone() }));
            ctx.remote_clients
                .subscribe(Arc::new(TauriRemoteClientsSink { app: app.handle().clone() }));
            ctx.autonomy
                .subscribe(Arc::new(TauriAutonomySink { app: app.handle().clone() }));
            app.manage(Arc::clone(&ctx));
            let web_access = Arc::new(WebAccess::new(ctx));
            app.manage(Arc::clone(&web_access));
            // Веб-доступ поднимается в фоне, если был включен в настройках:
            // окно не должно ждать привязки порта.
            tauri::async_runtime::spawn(async move {
                web_access.start_if_enabled().await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_sessions,
            commands::session_history,
            commands::delete_session,
            commands::rename_session,
            commands::read_image_data_url,
            commands::start_session,
            commands::stop_session,
            commands::watch_session,
            commands::unwatch_session,
            commands::workspace_tabs,
            commands::workspace_add_tab,
            commands::workspace_remove_tab,
            commands::workspace_rename_tab,
            commands::workspace_replace_tabs,
            commands::send_user_message,
            commands::answer_permission,
            commands::answer_user_question,
            commands::interrupt_session,
            commands::set_permission_mode,
            commands::set_model,
            commands::stop_background_task,
            commands::read_task_output,
            commands::list_local_commands,
            commands::capabilities_list,
            commands::capability_file_read,
            commands::capability_file_write,
            commands::night_queue_read,
            commands::night_queue_write,
            commands::search_paths,
            commands::home_dir,
            commands::folder_exists,
            commands::live_sessions,
            commands::autonomy_state,
            commands::autonomy_start,
            commands::autonomy_control,
            commands::remote_clients,
            commands::open_external_url,
            commands::open_in_explorer,
            commands::open_file,
            commands::copy_files_to_clipboard,
            commands::save_text_file,
            commands::run_shell_command,
            commands::generate_commit_message,
            commands::checkpoint_create,
            commands::checkpoint_list,
            commands::checkpoint_restore_plan,
            commands::checkpoint_restore,
            commands::checkpoint_diff,
            commands::checkpoint_restore_file,
            commands::push_config,
            commands::push_update_config,
            commands::push_send,
            commands::push_test,
            commands::search_history,
            commands::memory_read,
            commands::memory_write,
            commands::voice_models_catalog,
            commands::app_version,
            directory_browse::list_directories,
            model_download::voice_model_status,
            model_download::download_voice_model,
            model_download::delete_voice_model,
            model_download::load_model_bytes,
            web::web_access_info,
            web::set_web_access,
            web::regenerate_web_token,
        ])
        .build(tauri::generate_context!())
        .expect("Не удалось собрать приложение Onto")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let ctx = app_handle.state::<Arc<AppContext>>();
                ctx.manager.stop_all();
            }
        });
}
