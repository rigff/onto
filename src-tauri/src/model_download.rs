//! Загрузка моделей tinyasr с Hugging Face и доступ к ним для WebView.
//! Модели скачиваются один раз в app_data/models и отдаются байтами по команде:
//! так frontend получает ArrayBuffer без настройки asset-протокола и CSP.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use flate2::read::GzDecoder;
use tauri::{AppHandle, Emitter, Manager};

const BASE_URL: &str = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main";
/// Пары (имя файла в репозитории, имя локального файла после распаковки).
const MODEL_FILES: [(&str, &str); 2] = [
    ("models/en-ru-uk.tzf.gz", "en-ru-uk.tzf"),
    ("models/silero_vad.onnx.gz", "silero_vad.onnx"),
];

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub models_dir: String,
    pub model_ready: bool,
    pub vad_ready: bool,
}

pub fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?.join("models");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

#[tauri::command]
pub async fn model_status(app: AppHandle) -> Result<ModelStatus, String> {
    tauri::async_runtime::spawn_blocking(move || model_status_blocking(&app))
        .await
        .map_err(|error| error.to_string())?
}

fn model_status_blocking(app: &AppHandle) -> Result<ModelStatus, String> {
    let dir = models_dir(app)?;
    Ok(ModelStatus {
        models_dir: dir.display().to_string(),
        model_ready: dir.join(MODEL_FILES[0].1).is_file(),
        vad_ready: dir.join(MODEL_FILES[1].1).is_file(),
    })
}

/// Скачивает отсутствующие модели; async-команда не замораживает UI
/// на время загрузки 35 МБ. Прогресс уходит событием "model-progress".
#[tauri::command]
pub async fn download_models(app: AppHandle) -> Result<ModelStatus, String> {
    let dir = models_dir(&app)?;
    let client = reqwest::Client::builder()
        .user_agent("onto/0.1")
        .build()
        .map_err(|error| error.to_string())?;

    for (remote_name, local_name) in MODEL_FILES {
        let local_path = dir.join(local_name);
        if local_path.is_file() {
            continue;
        }
        download_one(&app, &client, remote_name, local_name, &local_path).await?;
        let _ = app.emit("model-status", model_status_blocking(&app)?);
    }
    model_status_blocking(&app)
}

async fn download_one(
    app: &AppHandle,
    client: &reqwest::Client,
    remote_name: &str,
    local_name: &str,
    local_path: &Path,
) -> Result<(), String> {
    let url = format!("{BASE_URL}/{remote_name}");
    let _ = app.emit("model-progress", serde_json::json!({ "file": local_name, "phase": "download" }));
    let response = client
        .get(&url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("Скачивание {local_name} не удалось: {error}"))?;
    let compressed = response.bytes().await.map_err(|error| error.to_string())?;
    // Распаковка на лету: файл приходит gzip, на диск пишется уже готовый tzf.
    let mut decoder = GzDecoder::new(compressed.as_ref());
    let mut bytes = Vec::new();
    decoder.read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    let mut file = File::create(local_path).map_err(|error| error.to_string())?;
    file.write_all(&bytes).map_err(|error| error.to_string())?;
    let _ = app.emit("model-progress", serde_json::json!({ "file": local_name, "phase": "done" }));
    Ok(())
}

/// Отдает файл модели фронтенду; Tauri доставляет результат как ArrayBuffer.
/// Имя проверяется по белому списку, чтобы команда не читала чужие файлы.
/// Чтение 40 МБ с диска - в отдельном потоке, чтобы не блокировать окно.
#[tauri::command]
pub async fn load_model_bytes(app: AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || load_model_bytes_blocking(&app, &name))
        .await
        .map_err(|error| error.to_string())?
}

fn load_model_bytes_blocking(app: &AppHandle, name: &str) -> Result<tauri::ipc::Response, String> {
    let file_name = Path::new(name)
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("Недопустимое имя файла")?;
    if !MODEL_FILES.iter().any(|(_, local)| *local == file_name) {
        return Err("Неизвестный файл модели".to_string());
    }
    let bytes = std::fs::read(models_dir(app)?.join(file_name)).map_err(|error| error.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}
