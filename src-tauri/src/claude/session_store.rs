//! Сканирование хранилища сессий Claude Code (~/.claude/projects).
//!
//! Формат записей внутренний для Claude Code и может меняться между версиями,
//! поэтому здесь парсятся только самые устойчивые поля: тип строки, текст
//! сообщений, имя инструмента и cwd.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde_json::Value;

use super::timestamps::parse_timestamp_ms;
use crate::models::{HistoryItem, SessionHistory, SessionMeta};

const TITLE_MAX_WORDS: usize = 6;
const TITLE_MAX_CHARS: usize = 48;
const META_SCAN_LINES: usize = 200;
const META_CACHE_MAX: usize = 512;
const HISTORY_ITEM_MAX: usize = 2000;
const TEXT_MAX_CHARS: usize = 20_000;
const THINKING_MAX_CHARS: usize = 8_000;
const TOOL_RESULT_MAX_CHARS: usize = 8_000;

/// Разобранный заголовок сессии; привязан к размеру и mtime файла.
struct CachedMeta {
    len: u64,
    modified_ms: i64,
    meta: SessionMeta,
}

/// Кэш заголовков: список сессий обновляется после каждого хода, и без кэша
/// он заново открывал и разбирал до полусотни файлов транскриптов.
fn meta_cache() -> &'static Mutex<HashMap<PathBuf, CachedMeta>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedMeta>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cached_meta(path: &Path, len: u64, modified_ms: i64) -> Option<SessionMeta> {
    let cache = meta_cache().lock().unwrap();
    cache
        .get(path)
        .filter(|entry| entry.len == len && entry.modified_ms == modified_ms)
        .map(|entry| entry.meta.clone())
}

fn remember_meta(path: &Path, len: u64, modified_ms: i64, meta: &SessionMeta) {
    let mut cache = meta_cache().lock().unwrap();
    if cache.len() >= META_CACHE_MAX {
        cache.clear();
    }
    cache.insert(
        path.to_path_buf(),
        CachedMeta { len, modified_ms, meta: meta.clone() },
    );
}

/// Домашний каталог пользователя: на Windows это USERPROFILE, на Unix - HOME.
pub fn home_dir() -> Option<PathBuf> {
    let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(variable).map(PathBuf::from)
}

/// Корень хранилища Claude Code; переопределяется через CLAUDE_CONFIG_DIR.
pub fn config_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR") {
        return PathBuf::from(dir);
    }
    home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".claude")
}

fn projects_dir() -> PathBuf {
    config_dir().join("projects")
}

/// Последние сессии из всех проектов, от новых к старым.
pub fn list_sessions(limit: usize) -> Result<Vec<SessionMeta>, String> {
    let mut candidates: Vec<(PathBuf, i64, u64)> = Vec::new();
    let projects = fs::read_dir(projects_dir()).map_err(|error| error.to_string())?;
    for project in projects.flatten() {
        let Ok(files) = fs::read_dir(project.path()) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
                continue;
            }
            // Время изменения файла и есть время последней активности сессии.
            let Ok(metadata) = file.metadata() else { continue };
            let Some(modified) = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|duration| duration.as_millis() as i64)
            else {
                continue;
            };
            candidates.push((path, modified, metadata.len()));
        }
    }

    candidates.sort_by(|left, right| right.1.cmp(&left.1));
    let mut result = Vec::new();
    for (path, modified, len) in candidates {
        if result.len() >= limit {
            break;
        }
        let meta = cached_meta(&path, len, modified).or_else(|| {
            let meta = parse_meta(&path, modified)?;
            remember_meta(&path, len, modified, &meta);
            Some(meta)
        });
        if let Some(meta) = meta {
            result.push(meta);
        }
    }
    Ok(result)
}

/// История сессии для отображения в чате и контекст последнего вызова модели.
pub fn session_history(session_id: &str) -> Result<SessionHistory, String> {
    let path = find_session_file(session_id).ok_or_else(|| "Сессия не найдена в хранилище".to_string())?;
    let file = File::open(&path).map_err(|error| error.to_string())?;
    let reader = BufReader::new(file);

    let mut items = Vec::new();
    let mut context_used: Option<u64> = None;
    let mut context_model: Option<String> = None;
    for line in reader.lines() {
        let Ok(line) = line else { continue };
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some((used, model)) = context_usage_from_line(&value) {
            context_used = Some(used);
            context_model = model.or(context_model);
        }
        let timestamp_ms = value.get("timestamp").and_then(Value::as_str).and_then(parse_timestamp_ms);
        for mut item in history_items_from_line(&value) {
            item.set_timestamp(timestamp_ms);
            items.push(item);
        }
        if items.len() >= HISTORY_ITEM_MAX {
            break;
        }
    }
    Ok(SessionHistory { items, context_used, context_model })
}

/// Токены последнего вызова модели в основном потоке (input плюс кэш):
/// sidechain-строки субагентов и синтетические сообщения без usage не в счет.
fn context_usage_from_line(line: &Value) -> Option<(u64, Option<String>)> {
    if line.get("type").and_then(Value::as_str) != Some("assistant") {
        return None;
    }
    if line.get("isSidechain").and_then(Value::as_bool).unwrap_or(false) {
        return None;
    }
    let message = line.get("message")?;
    let model = message.get("model").and_then(Value::as_str);
    if model == Some("<synthetic>") {
        return None;
    }
    let usage = message.get("usage")?;
    let tokens = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
    let used = tokens("input_tokens")
        + tokens("cache_read_input_tokens")
        + tokens("cache_creation_input_tokens");
    if used == 0 {
        return None;
    }
    Some((used, model.map(str::to_string)))
}

/// Удаляет транскрипт сессии и её служебную папку (субагенты) с диска.
pub fn delete_session(session_id: &str) -> Result<(), String> {
    // Идентификатор приходит из UI: пропускаем только uuid-подобные строки,
    // чтобы имя файла не могло выйти за пределы хранилища.
    if session_id.is_empty() || !session_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Недопустимый идентификатор сессии".to_string());
    }
    let path = find_session_file(session_id).ok_or_else(|| "Сессия не найдена в хранилище".to_string())?;
    fs::remove_file(&path).map_err(|error| error.to_string())?;
    if let Some(parent) = path.parent() {
        let data_dir = parent.join(session_id);
        if data_dir.is_dir() {
            fs::remove_dir_all(&data_dir).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// Ищет файл транскрипта сессии по всем проектным директориям.
fn find_session_file(session_id: &str) -> Option<PathBuf> {
    let projects = fs::read_dir(projects_dir()).ok()?;
    for project in projects.flatten() {
        let candidate = project.path().join(format!("{session_id}.jsonl"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Заголовок сессии и cwd читаются из первых строк: дальше файла не идем,
/// чтобы сканирование списка оставалось быстрым. Имя берется из ai-title
/// (его пишет сам Claude Code), запасной вариант - первые слова сообщения.
fn parse_meta(path: &Path, modified_ms: i64) -> Option<SessionMeta> {
    let file = File::open(path).ok()?;
    let reader = BufReader::new(file);
    let mut fallback_title: Option<String> = None;
    let mut ai_title: Option<String> = None;
    let mut cwd: Option<String> = None;

    for line in reader.lines().take(META_SCAN_LINES) {
        let Ok(line) = line else { continue };
        // Полный разбор JSON нужен первым строкам ради cwd и текста, а дальше
        // только редким строкам ai-title: остальные пропускаем без парсинга.
        let needs_full_parse = cwd.is_none() || fallback_title.is_none();
        if !needs_full_parse && !line.contains("\"type\":\"ai-title\"") {
            continue;
        }
        // Строка может быть не-JSON (артефакт старого формата) - пропускаем.
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if cwd.is_none() {
            cwd = value.get("cwd").and_then(Value::as_str).map(str::to_string);
        }
        if value.get("type").and_then(Value::as_str) == Some("ai-title") {
            if let Some(text) = value.get("aiTitle").and_then(Value::as_str) {
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    ai_title = Some(trimmed.to_string());
                }
            }
            continue;
        }
        if fallback_title.is_none() {
            fallback_title = user_text(&value).map(|text| concise_title(&text));
        }
    }

    let id = path.file_stem()?.to_str()?.to_string();
    Some(SessionMeta {
        id,
        cwd: cwd.unwrap_or_default(),
        title: ai_title.or(fallback_title).unwrap_or_else(|| "Без названия".to_string()),
        last_updated_ms: modified_ms,
    })
}

/// Короткое имя из первых слов сообщения; алгоритм совпадает с фронтендом.
fn concise_title(text: &str) -> String {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    // Ведущая markdown-разметка (```, #, >) именем сессии быть не должна.
    let normalized = normalized
        .trim_start_matches(|c: char| matches!(c, '`' | '*' | '#' | '>' | '_' | '-' | ' '))
        .to_string();
    let words: Vec<&str> = normalized.split(' ').filter(|word| !word.is_empty()).collect();
    let mut picked: Vec<&str> = Vec::new();
    let mut length = 0usize;
    for word in &words {
        if picked.len() >= TITLE_MAX_WORDS || length + word.chars().count() > TITLE_MAX_CHARS {
            break;
        }
        picked.push(word);
        length += word.chars().count() + 1;
    }
    if picked.is_empty() {
        return normalized.chars().take(TITLE_MAX_CHARS).collect();
    }
    let joined = picked.join(" ");
    let trimmed = joined.trim_end_matches(|c: char| matches!(c, ',' | ';' | ':' | '.' | '!' | '?' | '-'));
    if picked.len() < words.len() {
        format!("{trimmed}...")
    } else {
        trimmed.to_string()
    }
}

fn history_items_from_line(line: &Value) -> Vec<HistoryItem> {
    match line.get("type").and_then(Value::as_str) {
        Some("user") => history_items_from_user(line),
        Some("assistant") => history_items_from_assistant(line),
        Some("system") => history_items_from_system(line),
        _ => Vec::new(),
    }
}

/// system-строка local_command несет вывод слеш-команды (/context, /model):
/// отдаем его текстом ассистента, чтобы история совпадала с живым чатом.
fn history_items_from_system(line: &Value) -> Vec<HistoryItem> {
    if line.get("subtype").and_then(Value::as_str) != Some("local_command") {
        return Vec::new();
    }
    let Some(content) = line.get("content").and_then(Value::as_str) else {
        return Vec::new();
    };
    let output = unwrap_tag(content, "local-command-stdout")
        .or_else(|| unwrap_tag(content, "local-command-stderr"))
        .unwrap_or_default();
    if output.trim().is_empty() {
        return Vec::new();
    }
    vec![HistoryItem::Assistant {
        text: output.trim().to_string(),
        timestamp_ms: None,
    }]
}

/// Текст внутри <tag>...</tag>; None, если обертки нет.
fn unwrap_tag<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let trimmed = text.trim();
    let opening = format!("<{tag}>");
    let closing = format!("</{tag}>");
    trimmed.strip_prefix(&opening).and_then(|rest| rest.strip_suffix(&closing))
}

fn history_items_from_user(line: &Value) -> Vec<HistoryItem> {
    // Служебные строки (isMeta, компактизации) в чат не попадают.
    if line.get("isMeta").and_then(Value::as_bool).unwrap_or(false) {
        return Vec::new();
    }
    let Some(content) = line.get("message").and_then(|m| m.get("content")) else {
        return Vec::new();
    };
    let mut items = Vec::new();
    let mut images = Vec::new();
    for block in content_blocks(content) {
        match block.get("type").and_then(Value::as_str) {
            Some("tool_result") => items.push(tool_result_item(block)),
            Some("image") => {
                if let Some(data_url) = image_data_url(block) {
                    images.push(data_url);
                }
            }
            _ => {}
        }
    }
    if let Some(text) = content_text(content) {
        items.push(HistoryItem::User {
            text: truncate(&text, TEXT_MAX_CHARS),
            images,
            timestamp_ms: None,
        });
    }
    items
}

/// Изображение из транскрипта как data URL; поддерживается только base64.
fn image_data_url(block: &Value) -> Option<String> {
    let source = block.get("source")?;
    if source.get("type").and_then(Value::as_str) != Some("base64") {
        return None;
    }
    let media_type = source.get("media_type").and_then(Value::as_str)?;
    let data = source.get("data").and_then(Value::as_str)?;
    Some(format!("data:{media_type};base64,{data}"))
}

fn history_items_from_assistant(line: &Value) -> Vec<HistoryItem> {
    let Some(content) = line.get("message").and_then(|m| m.get("content")) else {
        return Vec::new();
    };
    let mut items = Vec::new();
    for block in content_blocks(content) {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => {
                let text = block.get("text").and_then(Value::as_str).unwrap_or_default();
                if !text.is_empty() {
                    items.push(HistoryItem::Assistant {
                        text: truncate(text, TEXT_MAX_CHARS),
                        timestamp_ms: None,
                    });
                }
            }
            Some("thinking") => {
                let text = block.get("thinking").and_then(Value::as_str).unwrap_or_default();
                if !text.is_empty() {
                    items.push(HistoryItem::Thinking {
                        text: truncate(text, THINKING_MAX_CHARS),
                        timestamp_ms: None,
                    });
                }
            }
            Some("tool_use") => {
                let name = block.get("name").and_then(Value::as_str).unwrap_or("?").to_string();
                let input = block.get("input").cloned().unwrap_or(Value::Null);
                let tool_use_id = block.get("id").and_then(Value::as_str).map(str::to_string);
                items.push(HistoryItem::ToolUse { name, input, tool_use_id, timestamp_ms: None });
            }
            _ => {}
        }
    }
    items
}

fn tool_result_item(block: &Value) -> HistoryItem {
    let text = block
        .get("content")
        .map(|content| {
            content
                .as_str()
                .map(str::to_string)
                .or_else(|| content_text(content))
                .unwrap_or_default()
        })
        .unwrap_or_default();
    HistoryItem::ToolResult {
        text: truncate(&text, TOOL_RESULT_MAX_CHARS),
        is_error: block.get("is_error").and_then(Value::as_bool).unwrap_or(false),
        tool_use_id: block.get("tool_use_id").and_then(Value::as_str).map(str::to_string),
        timestamp_ms: None,
    }
}

/// Текст сообщения: строка целиком либо склейка текстовых блоков.
fn content_text(content: &Value) -> Option<String> {
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    let joined: String = content_blocks(content)
        .into_iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|block| block.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n\n");
    (!joined.is_empty()).then_some(joined)
}

fn content_blocks(content: &Value) -> Vec<&Value> {
    content.as_array().map(|blocks| blocks.iter().collect()).unwrap_or_default()
}

/// Первый текст первого сообщения пользователя; tool_result не считается.
fn user_text(line: &Value) -> Option<String> {
    if line.get("type").and_then(Value::as_str) != Some("user") {
        return None;
    }
    if line.get("isMeta").and_then(Value::as_bool).unwrap_or(false) {
        return None;
    }
    let content = line.get("message")?.get("content")?;
    let text = content_text(content)?;
    // Служебные сообщения (слеш-команды, уведомления задач, пометки
    // о прерывании запроса) не заголовок сессии.
    let trimmed = text.trim_start();
    if trimmed.starts_with('<') || trimmed.starts_with("[Request interrupted") {
        return None;
    }
    (!text.trim().is_empty()).then_some(text)
}

fn truncate(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let cut: String = text.chars().take(max_chars).collect();
    format!("{cut}...")
}
