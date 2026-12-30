//! Поиск по всей истории сессий (B6): локальный индекс текста сообщений
//! транскриптов в данных приложения. Индекс строится при первом поиске и
//! дальше обновляется инкрементально - перечитываются только изменившиеся
//! файлы, поэтому старт приложения поиск не тормозит.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::claude::session_store;
use crate::claude::timestamps::parse_timestamp_ms;
use crate::models::SessionMeta;

const INDEX_FILE: &str = "search-index.json";
const INDEX_VERSION: u32 = 1;
const INDEXED_SESSIONS_LIMIT: usize = 1000;
const HIT_LIMIT_DEFAULT: usize = 50;
const HIT_LIMIT_MAX: usize = 200;
const QUERY_TOKEN_LIMIT: usize = 8;
const SNIPPET_RADIUS_CHARS: usize = 70;
const MAX_INDEXED_TEXT_CHARS: usize = 20_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IndexedMessage {
    /// user | assistant.
    role: String,
    text: String,
    #[serde(default)]
    timestamp_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
    session_id: String,
    title: String,
    cwd: String,
    len: u64,
    modified_ms: i64,
    messages: Vec<IndexedMessage>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IndexData {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    files: HashMap<String, FileEntry>,
}

/// Параметры поиска: фраза, необязательные фильтры папки и даты.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchParams {
    pub query: String,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub since_ms: Option<i64>,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub session_id: String,
    pub title: String,
    pub cwd: String,
    pub role: String,
    pub snippet: String,
    pub timestamp_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub hits: Vec<SearchHit>,
    pub total: usize,
    pub scanned_sessions: usize,
}

pub struct HistorySearch {
    path: PathBuf,
    index: Mutex<Option<IndexData>>,
}

impl HistorySearch {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            path: data_dir.join(INDEX_FILE),
            index: Mutex::new(None),
        }
    }

    /// Ищет фразу по всем сессиям; перед поиском обновляет изменившиеся файлы.
    pub fn search(&self, params: SearchParams) -> Result<SearchResponse, String> {
        let tokens = query_tokens(&params.query);
        if tokens.is_empty() {
            return Err("Пустой запрос".to_string());
        }
        let mut guard = self
            .index
            .lock()
            .map_err(|_| "Индекс поиска временно недоступен".to_string())?;
        let data = guard.get_or_insert_with(|| load_index(&self.path));
        if refresh_index(data) {
            save_index(&self.path, data);
        }
        Ok(run_search(data, &tokens, &params))
    }
}

fn load_index(path: &Path) -> IndexData {
    let parsed = fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<IndexData>(&text).ok());
    match parsed {
        Some(data) if data.version == INDEX_VERSION => data,
        _ => IndexData::default(),
    }
}

fn save_index(path: &Path, data: &IndexData) {
    if let Ok(text) = serde_json::to_string(data) {
        let temp = path.with_extension("json.part");
        if fs::write(&temp, text).is_ok() {
            let _ = fs::rename(&temp, path);
        }
    }
}

/// Дочитывает изменившиеся транскрипты; true - индекс поменялся.
fn refresh_index(data: &mut IndexData) -> bool {
    data.version = INDEX_VERSION;
    let Ok(metas) = session_store::list_sessions(INDEXED_SESSIONS_LIMIT) else {
        return false;
    };
    let mut changed = false;
    let mut seen: HashMap<String, ()> = HashMap::new();
    for meta in &metas {
        let Some(path) = session_store::session_file(&meta.id) else {
            continue;
        };
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        let modified_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0);
        let key = path.to_string_lossy().to_string();
        seen.insert(key.clone(), ());
        let len = metadata.len();
        if let Some(entry) = data.files.get(&key) {
            if entry.len == len && entry.modified_ms == modified_ms && entry.title == meta.title {
                continue;
            }
        }
        if let Some(entry) = index_file(&path, meta, len, modified_ms) {
            data.files.insert(key, entry);
            changed = true;
        }
    }
    let before = data.files.len();
    data.files.retain(|key, _| seen.contains_key(key));
    changed || data.files.len() != before
}

fn index_file(path: &Path, meta: &SessionMeta, len: u64, modified_ms: i64) -> Option<FileEntry> {
    let text = fs::read_to_string(path).ok()?;
    let mut messages = Vec::new();
    for line in text.lines() {
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let timestamp_ms = value
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_timestamp_ms);
        match value.get("type").and_then(Value::as_str) {
            Some("user") => {
                if value.get("isMeta").and_then(Value::as_bool).unwrap_or(false)
                    || value.get("isCompactSummary").and_then(Value::as_bool).unwrap_or(false)
                {
                    continue;
                }
                if let Some(content) = extract_text(value.pointer("/message/content")) {
                    if is_searchable_user_text(&content) {
                        messages.push(IndexedMessage {
                            role: "user".to_string(),
                            text: truncate_chars(&content, MAX_INDEXED_TEXT_CHARS),
                            timestamp_ms,
                        });
                    }
                }
            }
            Some("assistant") => {
                if let Some(content) = extract_text(value.pointer("/message/content")) {
                    if !content.trim().is_empty() {
                        messages.push(IndexedMessage {
                            role: "assistant".to_string(),
                            text: truncate_chars(&content, MAX_INDEXED_TEXT_CHARS),
                            timestamp_ms,
                        });
                    }
                }
            }
            _ => {}
        }
    }
    Some(FileEntry {
        session_id: meta.id.clone(),
        title: meta.title.clone(),
        cwd: meta.cwd.clone(),
        len,
        modified_ms,
        messages,
    })
}

/// Текст сообщения из content транскрипта: строка или блоки type=text.
fn extract_text(content: Option<&Value>) -> Option<String> {
    let content = content?;
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    let blocks = content.as_array()?;
    let parts: Vec<&str> = blocks
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|block| block.get("text").and_then(Value::as_str))
        .filter(|text| !text.trim().is_empty())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("\n"))
    }
}

/// Служебный текст транскрипта (уведомления, команды, наши автопродолжения)
/// в поиск по переписке не попадает.
fn is_searchable_user_text(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    const SKIP_PREFIXES: [&str; 8] = [
        "<",
        "[Request interrupted",
        "API Error:",
        "[Image: original ",
        "[Image #",
        "Продолжай автономную работу по инструкции",
        "Контекст диалога сжат.",
        "Проверки после хода не прошли",
    ];
    !SKIP_PREFIXES.iter().any(|prefix| trimmed.starts_with(prefix))
}

fn query_tokens(query: &str) -> Vec<String> {
    let mut tokens: Vec<String> = Vec::new();
    for word in query.split_whitespace() {
        let token: String = word.chars().take(60).collect::<String>().to_lowercase();
        if token.is_empty() || tokens.contains(&token) {
            continue;
        }
        tokens.push(token);
        if tokens.len() >= QUERY_TOKEN_LIMIT {
            break;
        }
    }
    tokens
}

fn normalize_cwd(cwd: &str) -> String {
    let slashed = cwd.trim().replace('\\', "/").trim_end_matches('/').to_string();
    if slashed.len() > 1 && slashed.as_bytes().get(1) == Some(&b':') {
        slashed.to_lowercase()
    } else {
        slashed
    }
}

fn run_search(data: &IndexData, tokens: &[String], params: &SearchParams) -> SearchResponse {
    let limit = params
        .limit
        .unwrap_or(HIT_LIMIT_DEFAULT)
        .clamp(1, HIT_LIMIT_MAX);
    let cwd_filter = params.cwd.as_deref().map(normalize_cwd);
    let mut matches: Vec<(SearchHit, i64)> = Vec::new();
    for entry in data.files.values() {
        if let Some(filter) = &cwd_filter {
            if normalize_cwd(&entry.cwd) != *filter {
                continue;
            }
        }
        for message in &entry.messages {
            if let Some(since_ms) = params.since_ms {
                match message.timestamp_ms {
                    Some(timestamp) if timestamp >= since_ms => {}
                    _ => continue,
                }
            }
            let lower = message.text.to_lowercase();
            if !tokens.iter().all(|token| lower.contains(token.as_str())) {
                continue;
            }
            let sort_key = message.timestamp_ms.unwrap_or(0);
            matches.push((
                SearchHit {
                    session_id: entry.session_id.clone(),
                    title: entry.title.clone(),
                    cwd: entry.cwd.clone(),
                    role: message.role.clone(),
                    snippet: build_snippet(&message.text, tokens),
                    timestamp_ms: message.timestamp_ms,
                },
                sort_key,
            ));
        }
    }
    matches.sort_by(|left, right| right.1.cmp(&left.1));
    let total = matches.len();
    let hits = matches.into_iter().take(limit).map(|(hit, _)| hit).collect();
    SearchResponse {
        hits,
        total,
        scanned_sessions: data.files.len(),
    }
}

/// Кусок текста вокруг первого совпадения с нормализацией пробелов.
fn build_snippet(text: &str, tokens: &[String]) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = compact.chars().collect();
    let mut folded: Vec<char> = Vec::with_capacity(chars.len());
    let mut folded_to_char: Vec<usize> = Vec::with_capacity(chars.len());
    for (index, ch) in chars.iter().enumerate() {
        for lower in ch.to_lowercase() {
            folded.push(lower);
            folded_to_char.push(index);
        }
    }
    let folded_text: String = folded.iter().collect();
    let match_position = tokens
        .iter()
        .filter_map(|token| folded_text.find(token.as_str()))
        .min()
        .map(|byte_index| {
            let folded_index = folded_text[..byte_index].chars().count();
            folded_to_char.get(folded_index).copied().unwrap_or(0)
        });
    let Some(position) = match_position else {
        return truncate_chars(&compact, SNIPPET_RADIUS_CHARS * 2);
    };
    let start = position.saturating_sub(SNIPPET_RADIUS_CHARS);
    let end = (position + SNIPPET_RADIUS_CHARS * 2).min(chars.len());
    let mut snippet = String::new();
    if start > 0 {
        snippet.push_str("...");
    }
    snippet.extend(chars[start..end].iter());
    if end < chars.len() {
        snippet.push_str("...");
    }
    snippet
}

fn truncate_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    text.chars().take(limit).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestEnv {
        _guard: std::sync::MutexGuard<'static, ()>,
        root: PathBuf,
        data_dir: PathBuf,
        previous: Option<std::ffi::OsString>,
    }

    impl TestEnv {
        fn new(name: &str) -> TestEnv {
            let guard = crate::test_env::ENV_LOCK.lock().unwrap();
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::temp_dir()
                .join(format!("onto-search-{name}-{}-{unique}", std::process::id()));
            let data_dir = root.join("app-data");
            fs::create_dir_all(root.join("projects").join("proj-a")).unwrap();
            fs::create_dir_all(&data_dir).unwrap();
            let previous = std::env::var_os("CLAUDE_CONFIG_DIR");
            std::env::set_var("CLAUDE_CONFIG_DIR", &root);
            TestEnv {
                _guard: guard,
                root,
                data_dir,
                previous,
            }
        }

        fn write_session(&self, project: &str, session_id: &str, lines: &[String]) {
            let dir = self.root.join("projects").join(project);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join(format!("{session_id}.jsonl")), lines.join("\n")).unwrap();
        }
    }

    impl Drop for TestEnv {
        fn drop(&mut self) {
            match &self.previous {
                Some(value) => std::env::set_var("CLAUDE_CONFIG_DIR", value),
                None => std::env::remove_var("CLAUDE_CONFIG_DIR"),
            }
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn session_lines() -> Vec<String> {
        vec![
            r#"{"type":"user","uuid":"u0","timestamp":"2026-12-29T10:00:00.000Z","cwd":"D:\\work\\app","message":{"role":"user","content":"Решили хранить пароль в менеджере секретов"}}"#.to_string(),
            r#"{"type":"assistant","timestamp":"2026-12-29T10:00:05.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Хорошо, так и сделаем: пароль только в менеджере секретов."}]}}"#.to_string(),
            r#"{"type":"user","isMeta":true,"timestamp":"2026-12-29T10:00:06.000Z","message":{"role":"user","content":"служебное пароль"}}"#.to_string(),
            r#"{"type":"user","uuid":"u1","timestamp":"2026-12-30T12:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Теперь переименуй кнопку отправки"}]}}"#.to_string(),
        ]
    }

    #[test]
    fn finds_phrase_in_closed_session_with_snippet_and_role() {
        let env = TestEnv::new("basic");
        env.write_session("proj-a", "session-1", &session_lines());
        let search = HistorySearch::new(&env.data_dir);
        let response = search
            .search(SearchParams {
                query: "менеджере секретов".into(),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(response.total, 2);
        assert_eq!(response.scanned_sessions, 1);
        let assistant = response
            .hits
            .iter()
            .find(|hit| hit.role == "assistant")
            .unwrap();
        assert_eq!(assistant.session_id, "session-1");
        assert!(assistant.snippet.contains("менеджере секретов"));
        assert!(assistant.timestamp_ms.is_some());
        // Служебные isMeta-строки в индекс не попадают.
        let meta = search
            .search(SearchParams {
                query: "служебное".into(),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(meta.total, 0);
        // Разные слова ищутся как «все слова фразы».
        let words = search
            .search(SearchParams {
                query: "кнопку отправки".into(),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(words.total, 1);
        assert_eq!(words.hits[0].role, "user");
    }

    #[test]
    fn filters_by_cwd_and_date() {
        let env = TestEnv::new("filters");
        env.write_session("proj-a", "session-1", &session_lines());
        let search = HistorySearch::new(&env.data_dir);
        let other_cwd = search
            .search(SearchParams {
                query: "пароль".into(),
                cwd: Some("C:\\other".into()),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(other_cwd.total, 0);
        let same_cwd = search
            .search(SearchParams {
                query: "пароль".into(),
                cwd: Some("d:/work/app/".into()),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(same_cwd.total, 2);
        // Фильтр по дате: сообщения 29 декабря старше 30-го.
        let since = parse_timestamp_ms("2026-12-30T00:00:00.000Z").unwrap();
        let recent = search
            .search(SearchParams {
                query: "пароль".into(),
                cwd: Some("d:/work/app".into()),
                since_ms: Some(since),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(recent.total, 0);
        // Свежая реплика 30-го находится при том же фильтре.
        let fresh = search
            .search(SearchParams {
                query: "кнопку".into(),
                since_ms: Some(since),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(fresh.total, 1);
    }

    #[test]
    fn index_updates_incrementally_when_transcript_changes() {
        let env = TestEnv::new("incremental");
        env.write_session("proj-a", "session-1", &session_lines());
        let search = HistorySearch::new(&env.data_dir);
        let first = search
            .search(SearchParams {
                query: "пароль".into(),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(first.total, 2);
        let mut lines = session_lines();
        lines.push(r#"{"type":"user","uuid":"u2","timestamp":"2026-12-30T13:00:00.000Z","message":{"role":"user","content":"Новый фиолетовый маяк"}}"#.to_string());
        env.write_session("proj-a", "session-1", &lines);
        let updated = search
            .search(SearchParams {
                query: "фиолетовый маяк".into(),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(updated.total, 1);
        assert!(updated.hits[0].snippet.contains("фиолетовый маяк"));
        // Сохраненный индекс переживает перезапуск: новый экземпляр ищет без сессий.
        let reopened = HistorySearch::new(&env.data_dir);
        let persisted = reopened
            .search(SearchParams {
                query: "кнопку отправки".into(),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(persisted.total, 1);
    }

    #[test]
    fn empty_query_and_missing_projects_are_handled() {
        let env = TestEnv::new("empty");
        let search = HistorySearch::new(&env.data_dir);
        assert!(search
            .search(SearchParams {
                query: "   ".into(),
                ..SearchParams::default()
            })
            .is_err());
        let _ = fs::remove_dir_all(env.root.join("projects"));
        let response = search
            .search(SearchParams {
                query: "пароль".into(),
                ..SearchParams::default()
            })
            .unwrap();
        assert_eq!(response.total, 0);
        assert_eq!(response.scanned_sessions, 0);
    }
}
