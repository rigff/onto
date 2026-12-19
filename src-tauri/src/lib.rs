mod claude;
mod commands;
mod external_url;
mod file_manager;
mod local_commands;
mod model_download;
mod models;
mod path_search;
mod shell_command;
mod task_output;
mod voice_models;

use claude::session_process::SessionProcessManager;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(SessionProcessManager::default());
            // Директория моделей создается заранее, чтобы не будить файловую
            // систему при первом использовании голоса.
            let handle = app.handle();
            let _ = model_download::models_dir(handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_sessions,
            commands::session_history,
            commands::delete_session,
            commands::read_image_data_url,
            commands::start_session,
            commands::stop_session,
            commands::send_user_message,
            commands::answer_permission,
            commands::answer_user_question,
            commands::interrupt_session,
            commands::set_permission_mode,
            commands::set_model,
            commands::stop_background_task,
            commands::read_task_output,
            commands::list_local_commands,
            commands::search_paths,
            commands::home_dir,
            commands::live_sessions,
            external_url::open_external_url,
            file_manager::open_in_explorer,
            shell_command::run_shell_command,
            model_download::voice_model_status,
            model_download::download_voice_model,
            model_download::delete_voice_model,
            model_download::load_model_bytes,
            voice_models::voice_models_catalog,
        ])
        .build(tauri::generate_context!())
        .expect("Не удалось собрать приложение Onto")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let manager = app_handle.state::<SessionProcessManager>();
                manager.stop_all();
            }
        });
}
