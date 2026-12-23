//! Загрузка голосовых моделей tinyasr с Hugging Face и доступ к ним для
//! браузера и WebView. Модели хранятся в app_data/models как <код>.tzf рядом
//! с silero_vad.onnx и tinylid.bin и отдаются фронтенду байтами по команде:
//! так клиент получает ArrayBuffer без настройки asset-протокола и CSP.
//! Каталог моделей - в voice_models.rs.

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use flate2::read::GzDecoder;
use tauri::State;

use crate::context::AppContext;

const BASE_URL: &str = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main";
const VAD_REMOTE_NAME: &str = "models/silero_vad.onnx.gz";
pub const VAD_LOCAL_NAME: &str = "silero_vad.onnx";
const TINYLID_REMOTE_NAME: &str = "models/tinylid.bin.gz";
pub const TINYLID_LOCAL_NAME: &str = "tinylid.bin";
const MODEL_SUFFIX: &str = ".tzf";
/// Одновременно идет только одна загрузка: два писателя одного файла
/// (автоскачивание при записи и кнопка в настройках) испортили бы архив.
static DOWNLOAD_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

/// Готовность голосовых моделей на диске для вкладки настроек.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModelStatus {
    pub models_dir: String,
    pub vad_ready: bool,
    /// Модель определения языка tinylid: без нее распознавание идет на одном стартовом языке.
    pub lid_ready: bool,
    /// Коды моделей, чьи файлы <код>.tzf уже лежат в каталоге моделей.
    pub installed: Vec<String>,
}

/// Код модели повторяет имя файла tinyasr: строчные латинские буквы, цифры,
/// дефис и подчеркивание. Белый список символов не дает выйти из каталога.
pub fn is_valid_model_code(code: &str) -> bool {
    !code.is_empty()
        && code
            .chars()
            .all(|symbol| symbol.is_ascii_lowercase() || symbol.is_ascii_digit() || symbol == '-' || symbol == '_')
}

/// Готовность моделей на диске; общая логика окна и веб-API.
pub async fn status(ctx: Arc<AppContext>) -> Result<VoiceModelStatus, String> {
    tauri::async_runtime::spawn_blocking(move || ctx.models_dir().map(|dir| status_for_dir(&dir)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn voice_model_status(ctx: State<'_, Arc<AppContext>>) -> Result<VoiceModelStatus, String> {
    status(Arc::clone(ctx.inner())).await
}

fn status_for_dir(dir: &Path) -> VoiceModelStatus {
    let mut installed: Vec<String> = std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok())
                .filter_map(|entry| {
                    let name = entry.file_name().into_string().ok()?;
                    let code = name.strip_suffix(MODEL_SUFFIX)?;
                    is_valid_model_code(code).then(|| code.to_string())
                })
                .collect()
        })
        .unwrap_or_default();
    installed.sort();
    VoiceModelStatus {
        models_dir: dir.display().to_string(),
        vad_ready: dir.join(VAD_LOCAL_NAME).is_file(),
        lid_ready: dir.join(TINYLID_LOCAL_NAME).is_file(),
        installed,
    }
}

/// Скачивает выбранную модель и Silero VAD, если их еще нет на диске;
/// общая логика окна и веб-API.
pub async fn download(ctx: Arc<AppContext>, code: String) -> Result<VoiceModelStatus, String> {
    if !is_valid_model_code(&code) {
        return Err("Недопустимый код модели".to_string());
    }
    let _guard = DownloadGuard::acquire()?;
    let dir = ctx.models_dir()?;
    let client = reqwest::Client::builder()
        .user_agent("onto/0.1")
        .build()
        .map_err(|error| error.to_string())?;

    for (remote_name, file_name) in [
        (VAD_REMOTE_NAME, VAD_LOCAL_NAME),
        (TINYLID_REMOTE_NAME, TINYLID_LOCAL_NAME),
    ] {
        let path = dir.join(file_name);
        if !path.is_file() {
            download_one(&client, remote_name, &path).await?;
        }
    }
    let local_path = dir.join(format!("{code}{MODEL_SUFFIX}"));
    if !local_path.is_file() {
        download_one(&client, &format!("models/{code}.tzf.gz"), &local_path).await?;
    }
    Ok(status_for_dir(&dir))
}

#[tauri::command]
pub async fn download_voice_model(ctx: State<'_, Arc<AppContext>>, code: String) -> Result<VoiceModelStatus, String> {
    download(Arc::clone(ctx.inner()), code).await
}

/// Захват на время загрузки; снимается при любом исходе команды.
struct DownloadGuard;

impl DownloadGuard {
    fn acquire() -> Result<Self, String> {
        DOWNLOAD_IN_PROGRESS
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .map(|_| DownloadGuard)
            .map_err(|_| "Скачивание модели уже идет".to_string())
    }
}

impl Drop for DownloadGuard {
    fn drop(&mut self) {
        DOWNLOAD_IN_PROGRESS.store(false, Ordering::Release);
    }
}

async fn download_one(client: &reqwest::Client, remote_name: &str, local_path: &Path) -> Result<(), String> {
    let file_name = local_path.file_name().and_then(|name| name.to_str()).unwrap_or("модель");
    let url = format!("{BASE_URL}/{remote_name}");
    let response = client
        .get(&url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("Скачивание {file_name} не удалось: {error}"))?;
    let compressed = response.bytes().await.map_err(|error| error.to_string())?;
    // Распаковка на лету: файл приходит gzip, на диск пишется уже готовый tzf.
    let mut decoder = GzDecoder::new(compressed.as_ref());
    let mut bytes = Vec::new();
    decoder.read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    // Сначала .part, потом переименование: оборванная загрузка не оставит
    // недописанный файл, который выглядел бы установленной моделью.
    let temp_path = local_path.with_extension("part");
    let write_result = File::create(&temp_path)
        .and_then(|mut file| file.write_all(&bytes))
        .and_then(|_| std::fs::rename(&temp_path, local_path));
    if let Err(error) = write_result {
        let _ = std::fs::remove_file(&temp_path);
        return Err(format!("Не удалось сохранить {file_name}: {error}"));
    }
    Ok(())
}

/// Удаляет скачанный файл модели с диска; общая логика окна и веб-API.
pub async fn delete(ctx: Arc<AppContext>, code: String) -> Result<VoiceModelStatus, String> {
    if !is_valid_model_code(&code) {
        return Err("Недопустимый код модели".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || delete_blocking(&ctx, &code))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_voice_model(ctx: State<'_, Arc<AppContext>>, code: String) -> Result<VoiceModelStatus, String> {
    delete(Arc::clone(ctx.inner()), code).await
}

fn delete_blocking(ctx: &AppContext, code: &str) -> Result<VoiceModelStatus, String> {
    let dir = ctx.models_dir()?;
    let path = dir.join(format!("{code}{MODEL_SUFFIX}"));
    if path.is_file() {
        std::fs::remove_file(&path).map_err(|error| format!("Не удалось удалить модель: {error}"))?;
    }
    Ok(status_for_dir(&dir))
}

/// Читает байты файла модели или VAD; имя проверяется по белому списку,
/// чтобы параметр не мог прочитать чужие файлы. Общая логика окна (через
/// IPC-ответ) и веб-сервера (HTTP-потоком). Чтение 40 МБ с диска - в
/// отдельном потоке, чтобы не вешать окно.
pub async fn read_model_bytes(ctx: Arc<AppContext>, name: String) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || read_model_bytes_blocking(&ctx, &name))
        .await
        .map_err(|error| error.to_string())?
}

pub fn read_model_bytes_blocking(ctx: &AppContext, name: &str) -> Result<Vec<u8>, String> {
    let allowed = name == VAD_LOCAL_NAME
        || name == TINYLID_LOCAL_NAME
        || name.strip_suffix(MODEL_SUFFIX).is_some_and(is_valid_model_code);
    if !allowed {
        return Err("Неизвестный файл модели".to_string());
    }
    std::fs::read(ctx.models_dir()?.join(name)).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn load_model_bytes(ctx: State<'_, Arc<AppContext>>, name: String) -> Result<tauri::ipc::Response, String> {
    read_model_bytes(Arc::clone(ctx.inner()), name)
        .await
        .map(tauri::ipc::Response::new)
}
