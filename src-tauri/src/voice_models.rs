//! Каталог голосовых моделей tinyasr: список файлов models/*.tzf.gz в
//! репозитории Hugging Face. Без сети отдаем запасной список известных
//! моделей: установленные и выбранная остаются видны и скачаются позже.

use std::sync::Mutex;

use crate::model_download::is_valid_model_code;

const TREE_URL: &str = "https://huggingface.co/api/models/TelegramMessenger/TinyASR/tree/main/models";
const REMOTE_PREFIX: &str = "models/";
const REMOTE_SUFFIX: &str = ".tzf.gz";

/// Модель из каталога: код (имя файла без расширения) и размер архива.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModelEntry {
    pub code: String,
    pub size_bytes: u64,
}

#[derive(Debug, serde::Deserialize)]
struct TreeEntry {
    path: String,
    size: u64,
}

/// Запасной набор на случай, когда Hugging Face недоступен при первом открытии.
const FALLBACK_MODELS: [(&str, u64); 38] = [
    ("am", 36730123),
    ("ar", 31288180),
    ("be", 36771925),
    ("bg-sr-hr-bs-sl-mk", 36792910),
    ("bn", 35834382),
    ("el", 35845004),
    ("en-es-it-pt", 32201841),
    ("en-fa", 30111631),
    ("en-km", 30127841),
    ("en-ru-uk", 33400935),
    ("fa", 35815690),
    ("fr-de", 32274593),
    ("gu-bn-pa-si-or-as", 38290793),
    ("he", 37799563),
    ("hi-mr-ur", 31845582),
    ("hu-fi-et", 37774766),
    ("id-ms", 31307736),
    ("ja", 38764152),
    ("ka-hy", 36813389),
    ("kk-ky", 37766858),
    ("ko", 37771646),
    ("ku", 36787158),
    ("lt-lv", 36807639),
    ("mn", 36715471),
    ("my", 35838550),
    ("nl-sv-no-da-is-af", 38278216),
    ("pl-cs-sk", 31813763),
    ("ro-sq", 36809390),
    ("ta-te-kn-ml", 38749394),
    ("tg", 36742394),
    ("th-lo", 36804870),
    ("tk", 36778359),
    ("tr-az", 31313496),
    ("tt-ba", 37754681),
    ("uz", 34192838),
    ("vi", 36794068),
    ("yue", 39728127),
    ("zh", 37248428),
];

static CATALOG_CACHE: Mutex<Option<Vec<VoiceModelEntry>>> = Mutex::new(None);

/// Список моделей tinyasr; refresh - перечитать каталог с Hugging Face.
#[tauri::command]
pub async fn voice_models_catalog(refresh: bool) -> Result<Vec<VoiceModelEntry>, String> {
    if !refresh {
        if let Some(cached) = cached_catalog() {
            return Ok(cached);
        }
    }
    match fetch_catalog().await {
        Ok(entries) => {
            store_catalog(&entries);
            Ok(entries)
        }
        // Явное обновление сообщает об ошибке, а прежний список остается на экране.
        Err(error) if refresh => Err(error),
        Err(_) => Ok(fallback_catalog()),
    }
}

async fn fetch_catalog() -> Result<Vec<VoiceModelEntry>, String> {
    let client = reqwest::Client::builder()
        .user_agent("onto/0.1")
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(TREE_URL)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("Не удалось получить список моделей: {error}"))?;
    let text = response.text().await.map_err(|error| error.to_string())?;
    let tree: Vec<TreeEntry> =
        serde_json::from_str(&text).map_err(|error| format!("Непонятный ответ каталога моделей: {error}"))?;
    let mut entries: Vec<VoiceModelEntry> = tree.into_iter().filter_map(parse_tree_entry).collect();
    if entries.is_empty() {
        return Err("Hugging Face вернул пустой список моделей".to_string());
    }
    entries.sort_by(|left, right| left.code.cmp(&right.code));
    Ok(entries)
}

fn parse_tree_entry(entry: TreeEntry) -> Option<VoiceModelEntry> {
    let file_name = entry.path.strip_prefix(REMOTE_PREFIX)?;
    let code = file_name.strip_suffix(REMOTE_SUFFIX)?;
    if !is_valid_model_code(code) {
        return None;
    }
    Some(VoiceModelEntry {
        code: code.to_string(),
        size_bytes: entry.size,
    })
}

fn fallback_catalog() -> Vec<VoiceModelEntry> {
    FALLBACK_MODELS
        .iter()
        .map(|&(code, size_bytes)| VoiceModelEntry {
            code: code.to_string(),
            size_bytes,
        })
        .collect()
}

fn cached_catalog() -> Option<Vec<VoiceModelEntry>> {
    CATALOG_CACHE.lock().ok()?.clone()
}

fn store_catalog(entries: &[VoiceModelEntry]) {
    if let Ok(mut cache) = CATALOG_CACHE.lock() {
        *cache = Some(entries.to_vec());
    }
}
