//! Сканирование хранилища сессий Claude Code (~/.claude/projects).
//!
//! Формат записей внутренний для Claude Code и может меняться между версиями,
//! поэтому здесь парсятся только самые устойчивые поля: тип строки, текст
//! сообщений, имя инструмента и cwd.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde_json::Value;

use super::timestamps::parse_timestamp_ms;
use crate::message_origins::MessageOrigins;
use crate::models::{CompactStats, HistoryItem, SessionHistory, SessionMeta};

const TITLE_MAX_WORDS: usize = 6;
const TITLE_MAX_CHARS: usize = 48;
const META_SCAN_LINES: usize = 200;
const META_CACHE_MAX: usize = 512;
const SESSION_PATH_CACHE_MAX: usize = 1024;
// Одна страница истории: лента все равно держит в DOM хвост из 120 записей,
// а лишние тысячи сообщений в памяти вкладки тормозят длинный аптайм.
const HISTORY_PAGE_ITEMS: usize = 400;
const TEXT_MAX_CHARS: usize = 20_000;
// Резюме компактизации пользователь копирует целиком, поэтому не режем его
// по общему лимиту сообщений.
const COMPACT_SUMMARY_MAX_CHARS: usize = 200_000;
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
/// origins подставляет метки удаленных устройств-отправителей по uuid строк.
/// before_offset - курсор более ранней страницы (earlierOffset прошлого ответа).
pub fn session_history(
    session_id: &str,
    origins: &MessageOrigins,
    before_offset: Option<u64>,
) -> Result<SessionHistory, String> {
    let path = find_session_file(session_id).ok_or_else(|| "Сессия не найдена в хранилище".to_string())?;
    parse_history_batch(&path, TAIL_CHUNK_BYTES, origins, before_offset, before_offset.is_none())
        .map_err(|error| error.to_string())
}

const TAIL_CHUNK_BYTES: usize = 256 * 1024;

/// История читается с конца файла: в длинных сессиях нужны последние
/// элементы, а разбор всего транскрипта - самая долгая часть открытия.
/// Обертки нужны тестам: боевой путь ходит через session_history с курсором.
#[cfg(test)]
fn parse_session_history_file(path: &Path, origins: &MessageOrigins) -> std::io::Result<SessionHistory> {
    parse_history_batch(path, TAIL_CHUNK_BYTES, origins, None, true)
}

#[cfg(test)]
fn parse_session_history_file_with_chunk(
    path: &Path,
    chunk_bytes: usize,
    origins: &MessageOrigins,
) -> std::io::Result<SessionHistory> {
    parse_history_batch(path, chunk_bytes, origins, None, true)
}

fn parse_history_batch(
    path: &Path,
    chunk_bytes: usize,
    origins: &MessageOrigins,
    before_offset: Option<u64>,
    with_context: bool,
) -> std::io::Result<SessionHistory> {
    let file_len = std::fs::metadata(path)?.len();
    let end_offset = before_offset.unwrap_or(file_len).min(file_len);
    let mut groups: Vec<Vec<HistoryItem>> = Vec::new();
    let mut collected = 0usize;
    let mut context_used: Option<u64> = None;
    let mut context_model: Option<String> = None;
    let mut context_input: Option<u64> = None;
    let mut context_cache_read: Option<u64> = None;
    let mut context_cache_creation: Option<u64> = None;
    // Где лежит резюме компактизации: статистика сжатия придет из строки
    // compact_boundary, которая в файле стоит перед ним.
    let mut compact_slot: Option<(usize, usize)> = None;
    let mut stopped_at: Option<u64> = None;
    read_lines_backwards(path, end_offset, chunk_bytes, |line_start, line| {
        // Служебные строки (progress, snapshot) пропускаем без разбора JSON.
        let Some(line_type) = declared_line_type(line) else { return true };
        if !matches!(line_type, "user" | "assistant" | "system") {
            return true;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else { return true };
        let compact_stats = compact_metadata_from_line(&value);
        // Сжатие контекста: если более поздних вызовов модели еще нет, размер
        // контекста - post_tokens из compact_boundary, а разбивка устарела.
        if let Some(stats) = &compact_stats {
            if with_context && context_used.is_none() {
                context_used = stats.post_tokens;
            }
        }
        // Идем от новых строк к старым: первый найденный usage - последний вызов.
        if with_context {
            if let Some(usage) = context_usage_from_line(&value) {
                if context_used.is_none() {
                    context_input = Some(usage.input);
                    context_cache_read = Some(usage.cache_read);
                    context_cache_creation = Some(usage.cache_creation);
                }
                context_used.get_or_insert(usage.used);
                if context_model.is_none() {
                    context_model = usage.model;
                }
            }
        }
        let timestamp_ms = value.get("timestamp").and_then(Value::as_str).and_then(parse_timestamp_ms);
        let mut group = history_items_from_line(&value, origins);
        // При чтении с конца compact_boundary встречается уже после резюме.
        if let Some((group_index, item_index)) = compact_slot {
            if let Some(stats) = compact_stats {
                if let Some(HistoryItem::CompactSummary { compact_stats, .. }) =
                    groups.get_mut(group_index).and_then(|group| group.get_mut(item_index))
                {
                    *compact_stats = Some(stats);
                }
                compact_slot = None;
            }
        }
        if group.is_empty() {
            return true;
        }
        // Строка перед резюме оказалась не boundary: статистики у него нет.
        compact_slot = None;
        for item in &mut group {
            item.set_timestamp(timestamp_ms);
        }
        let summary_index = group
            .iter()
            .position(|item| matches!(item, HistoryItem::CompactSummary { .. }));
        collected += group.len();
        let group_index = groups.len();
        groups.push(group);
        if let Some(item_index) = summary_index {
            compact_slot = Some((group_index, item_index));
        }
        if collected >= HISTORY_PAGE_ITEMS {
            stopped_at = Some(line_start);
            return false;
        }
        true
    })?;
    let mut items: Vec<HistoryItem> = Vec::with_capacity(collected);
    for mut group in groups.into_iter().rev() {
        items.append(&mut group);
    }
    let earlier_offset = stopped_at.filter(|offset| *offset > 0);
    Ok(SessionHistory {
        items,
        earlier_offset,
        context_used,
        context_model,
        context_input,
        context_cache_read,
        context_cache_creation,
    })
}

/// Отдает непустые строки файла от end_offset к началу; visit получает
/// смещение начала строки в файле. false из visit - остановиться.
fn read_lines_backwards(
    path: &Path,
    end_offset: u64,
    chunk_bytes: usize,
    mut visit: impl FnMut(u64, &[u8]) -> bool,
) -> std::io::Result<()> {
    let mut file = File::open(path)?;
    let mut position = end_offset;
    let mut carry: Vec<u8> = Vec::new();
    while position > 0 {
        let size = std::cmp::min(position, chunk_bytes as u64) as usize;
        position -= size as u64;
        file.seek(SeekFrom::Start(position))?;
        let mut buffer = vec![0u8; size];
        file.read_exact(&mut buffer)?;
        buffer.extend_from_slice(&carry);
        let parts: Vec<&[u8]> = buffer.split(|&byte| byte == b'\n').collect();
        let mut starts = Vec::with_capacity(parts.len());
        let mut rel = 0usize;
        for part in &parts {
            starts.push(position + rel as u64);
            rel += part.len() + 1;
        }
        // При чтении с середины файла первый кусок - недочитанное начало строки.
        let first_complete = if position > 0 { 1 } else { 0 };
        for index in (first_complete..parts.len()).rev() {
            let line = parts[index];
            if line.is_empty() {
                continue;
            }
            if !visit(starts[index], line) {
                return Ok(());
            }
        }
        carry = if position > 0 {
            parts.first().map(|part| part.to_vec()).unwrap_or_default()
        } else {
            Vec::new()
        };
    }
    Ok(())
}

/// Верхнеуровневое поле "type" строки транскрипта без полного разбора JSON:
/// быстрый скан байтов со слежением за строками и глубиной вложенности.
fn declared_line_type(line: &[u8]) -> Option<&str> {
    let mut index = 0;
    let mut depth = 0usize;
    while index < line.len() {
        match line[index] {
            b'"' => {
                let start = index + 1;
                let end = skip_json_string(line, start)?;
                if depth == 1 && &line[start..end] == b"type" {
                    if let Some(value) = read_type_value(line, end + 1) {
                        return Some(value);
                    }
                }
                index = end + 1;
            }
            b'{' | b'[' => {
                depth += 1;
                index += 1;
            }
            b'}' | b']' => {
                depth = depth.saturating_sub(1);
                index += 1;
            }
            _ => index += 1,
        }
    }
    None
}

fn skip_json_string(line: &[u8], mut index: usize) -> Option<usize> {
    while index < line.len() {
        match line[index] {
            b'\\' => index += 2,
            b'"' => return Some(index),
            _ => index += 1,
        }
    }
    None
}

fn read_type_value(line: &[u8], mut index: usize) -> Option<&str> {
    while line.get(index).is_some_and(|byte| byte.is_ascii_whitespace()) {
        index += 1;
    }
    if line.get(index) != Some(&b':') {
        return None;
    }
    index += 1;
    while line.get(index).is_some_and(|byte| byte.is_ascii_whitespace()) {
        index += 1;
    }
    if line.get(index) != Some(&b'"') {
        return None;
    }
    let start = index + 1;
    let end = skip_json_string(line, start)?;
    std::str::from_utf8(&line[start..end]).ok()
}

/// Usage последнего вызова модели в основном потоке: суммарный контекст,
/// разбивка по видам токенов и имя модели.
struct ContextUsage {
    used: u64,
    model: Option<String>,
    input: u64,
    cache_read: u64,
    cache_creation: u64,
}

/// Токены последнего вызова модели в основном потоке (input плюс кэш):
/// sidechain-строки субагентов и синтетические сообщения без usage не в счет.
fn context_usage_from_line(line: &Value) -> Option<ContextUsage> {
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
    let input = tokens("input_tokens");
    let cache_read = tokens("cache_read_input_tokens");
    let cache_creation = tokens("cache_creation_input_tokens");
    let used = input + cache_read + cache_creation;
    if used == 0 {
        return None;
    }
    Some(ContextUsage {
        used,
        model: model.map(str::to_string),
        input,
        cache_read,
        cache_creation,
    })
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

/// Расположение файлов сессий: поиск по всем проектам нужен только один раз.
fn session_path_cache() -> &'static Mutex<HashMap<String, PathBuf>> {
    static CACHE: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Записывает ручное имя в транскрипт записью custom-title, как это делает
/// сам Claude Code по /rename, и ставит ее первой строкой файла.
pub fn write_custom_title(session_id: &str, title: &str) -> Result<(), String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err("Пустое имя сессии".to_string());
    }
    let path = find_session_file(session_id)
        .ok_or_else(|| "Сессия еще не сохранена в хранилище".to_string())?;
    let content = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let record = serde_json::json!({
        "type": "custom-title",
        "customTitle": trimmed,
        "sessionId": session_id,
    });
    let mut rebuilt = String::with_capacity(content.len() + 96);
    rebuilt.push_str(&record.to_string());
    rebuilt.push('\n');
    for line in content.lines() {
        if is_custom_title_line(line) {
            continue;
        }
        rebuilt.push_str(line);
        rebuilt.push('\n');
    }
    let temp_path = path.with_extension("jsonl.part");
    fs::write(&temp_path, rebuilt).map_err(|error| error.to_string())?;
    fs::rename(&temp_path, &path).map_err(|error| error.to_string())?;
    // Длина файла могла совпасть с прежней: сбрасываем кэш меты адресно.
    meta_cache().lock().unwrap().remove(&path);
    Ok(())
}

fn is_custom_title_line(line: &str) -> bool {
    if !line.contains("\"custom-title\"") {
        return false;
    }
    serde_json::from_str::<Value>(line)
        .ok()
        .is_some_and(|value| value.get("type").and_then(Value::as_str) == Some("custom-title"))
}

/// Ищет файл транскрипта сессии по всем проектным директориям.
/// Файл транскрипта сессии по ее id (для индекса поиска по истории).
pub(crate) fn session_file(session_id: &str) -> Option<PathBuf> {
    find_session_file(session_id)
}

fn find_session_file(session_id: &str) -> Option<PathBuf> {
    let cached = {
        let cache = session_path_cache().lock().unwrap();
        cache.get(session_id).cloned()
    };
    if let Some(path) = cached {
        if path.is_file() {
            return Some(path);
        }
    }
    let projects = fs::read_dir(projects_dir()).ok()?;
    for project in projects.flatten() {
        let candidate = project.path().join(format!("{session_id}.jsonl"));
        if candidate.is_file() {
            let mut cache = session_path_cache().lock().unwrap();
            if cache.len() >= SESSION_PATH_CACHE_MAX {
                cache.clear();
            }
            cache.insert(session_id.to_string(), candidate.clone());
            return Some(candidate);
        }
    }
    None
}

/// Заголовок сессии и cwd читаются из первых строк: дальше файла не идем,
/// чтобы сканирование списка оставалось быстрым. Ручное имя из /rename
/// (custom-title) важнее ai-title, а запасной вариант - первые слова сообщения.
fn parse_meta(path: &Path, modified_ms: i64) -> Option<SessionMeta> {
    let file = File::open(path).ok()?;
    let reader = BufReader::new(file);
    let mut fallback_title: Option<String> = None;
    let mut ai_title: Option<String> = None;
    let mut custom_title: Option<String> = None;
    let mut cwd: Option<String> = None;

    let mut lines = reader.lines();
    for line in lines.by_ref().take(META_SCAN_LINES) {
        let Ok(line) = line else { continue };
        // Полный разбор JSON нужен первым строкам ради cwd и текста, а дальше
        // только редким строкам заголовков: остальные пропускаем без парсинга.
        let needs_full_parse = cwd.is_none() || fallback_title.is_none();
        let title_line = line.contains("\"type\":\"ai-title\"")
            || line.contains("\"type\":\"custom-title\"");
        if !needs_full_parse && !title_line {
            continue;
        }
        custom_title = read_title_record(&line, custom_title);
        ai_title = read_ai_title_record(&line, ai_title);
        // Строка может быть не-JSON (артефакт старого формата) - пропускаем.
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if cwd.is_none() {
            cwd = value.get("cwd").and_then(Value::as_str).map(str::to_string);
        }
        if matches!(
            value.get("type").and_then(Value::as_str),
            Some("ai-title") | Some("custom-title")
        ) {
            continue;
        }
        if fallback_title.is_none() {
            fallback_title = user_text(&value).map(|text| concise_title(&text));
        }
    }

    // /rename может дописать custom-title и в хвост длинного транскрипта:
    // читаем только последний кусок файла, а не весь транскрипт целиком.
    if let Some(tail_title) = tail_custom_title(path) {
        custom_title = Some(tail_title);
    }

    let id = path.file_stem()?.to_str()?.to_string();
    Some(SessionMeta {
        id,
        cwd: cwd.unwrap_or_default(),
        title: custom_title
            .or(ai_title)
            .or(fallback_title)
            .unwrap_or_else(|| "Без названия".to_string()),
        last_updated_ms: modified_ms,
    })
}

/// Хвост файла в поисках последнего custom-title: /rename дописывает запись
/// в конец, а читать много мегабайт ради одной строки не хочется.
fn tail_custom_title(path: &Path) -> Option<String> {
    const TAIL_BYTES: u64 = 64 * 1024;
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(start)).ok()?;
    let reader = BufReader::new(file);
    let mut title: Option<String> = None;
    for (index, line) in reader.lines().enumerate() {
        let Ok(line) = line else { continue };
        // Если начали с середины файла, первая строка может быть обрезана.
        if index == 0 && start > 0 {
            continue;
        }
        if !line.contains("\"type\":\"custom-title\"") {
            continue;
        }
        title = read_title_record(&line, title);
    }
    title
}

/// Ручное имя из записи /rename (custom-title), если строка про нее.
fn read_title_record(line: &str, current: Option<String>) -> Option<String> {
    if !line.contains("\"custom-title\"") {
        return current;
    }
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return current;
    };
    if value.get("type").and_then(Value::as_str) != Some("custom-title") {
        return current;
    }
    value
        .get("customTitle")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
        .or(current)
}

/// Автоматическое имя из записи ai-title, если строка про нее.
fn read_ai_title_record(line: &str, current: Option<String>) -> Option<String> {
    if !line.contains("\"ai-title\"") {
        return current;
    }
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return current;
    };
    if value.get("type").and_then(Value::as_str) != Some("ai-title") {
        return current;
    }
    value
        .get("aiTitle")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
        .or(current)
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

fn history_items_from_line(line: &Value, origins: &MessageOrigins) -> Vec<HistoryItem> {
    match line.get("type").and_then(Value::as_str) {
        Some("user") => history_items_from_user(line, origins),
        Some("assistant") => history_items_from_assistant(line),
        Some("system") => history_items_from_system(line),
        _ => Vec::new(),
    }
}

/// system-строка local_command несет вывод слеш-команды (/config, /model):
/// отдаем его отдельным видом "вывод команды", а не ответом модели, иначе
/// markdown схлопывает переносы строк и съедает угловые скобки вроде <value>.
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
    vec![HistoryItem::CommandOutput {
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

fn history_items_from_user(line: &Value, origins: &MessageOrigins) -> Vec<HistoryItem> {
    // Служебные строки isMeta (вызовы команд, уведомления) в чат не попадают.
    if line.get("isMeta").and_then(Value::as_bool).unwrap_or(false) {
        return Vec::new();
    }
    let Some(content) = line.get("message").and_then(|m| m.get("content")) else {
        return Vec::new();
    };
    let text = content_text(content);
    // Резюме компактизации - служебный контекст, а не реплика пользователя.
    if line.get("isCompactSummary").and_then(Value::as_bool).unwrap_or(false) {
        return text
            .map(|value| HistoryItem::CompactSummary {
                text: truncate(&value, COMPACT_SUMMARY_MAX_CHARS),
                compact_stats: None,
                timestamp_ms: None,
            })
            .into_iter()
            .collect();
    }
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
    // Сообщение может быть из одних картинок без подписи: пузырь с
    // изображениями тоже часть истории, а не только текстовое сообщение.
    if text.is_some() || !images.is_empty() {
        let uuid = line.get("uuid").and_then(Value::as_str).map(str::to_string);
        let origin = uuid.as_deref().and_then(|value| origins.get(value));
        items.push(HistoryItem::User {
            text: text.map(|value| truncate(&value, TEXT_MAX_CHARS)).unwrap_or_default(),
            images,
            origin,
            uuid,
            timestamp_ms: None,
        });
    }
    items
}

/// Цифры сжатия контекста из system-строки compact_boundary. Транскрипт
/// пишет их в camelCase (compactMetadata), а поток CLI - в snake_case:
/// принимаем оба варианта.
fn compact_metadata_from_line(line: &Value) -> Option<CompactStats> {
    if line.get("type").and_then(Value::as_str) != Some("system")
        || line.get("subtype").and_then(Value::as_str) != Some("compact_boundary")
    {
        return None;
    }
    let meta = line.get("compactMetadata").or_else(|| line.get("compact_metadata"))?;
    let number = |camel: &str, snake: &str| {
        meta.get(camel).or_else(|| meta.get(snake)).and_then(Value::as_u64)
    };
    let stats = CompactStats {
        pre_tokens: number("preTokens", "pre_tokens"),
        post_tokens: number("postTokens", "post_tokens"),
        duration_ms: number("durationMs", "duration_ms"),
    };
    (stats.pre_tokens.is_some() || stats.post_tokens.is_some() || stats.duration_ms.is_some())
        .then_some(stats)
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
    if line.get("isMeta").and_then(Value::as_bool).unwrap_or(false)
        || line.get("isCompactSummary").and_then(Value::as_bool).unwrap_or(false)
    {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_history_path(name: &str) -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let mut path = std::env::temp_dir();
        path.push(format!("onto-history-{name}-{}-{unique}.jsonl", std::process::id()));
        path
    }

    fn user_line(text: &str) -> String {
        format!(
            r#"{{"type":"user","timestamp":"2026-12-19T10:00:00.000Z","message":{{"role":"user","content":"{text}"}}}}"#
        )
    }

    fn assistant_line(text: &str, used_tokens: u64) -> String {
        format!(
            r#"{{"message":{{"role":"assistant","model":"m","usage":{{"input_tokens":{used_tokens},"cache_read_input_tokens":0,"cache_creation_input_tokens":0}},"content":[{{"type":"text","text":"{text}"}}]}},"type":"assistant","timestamp":"2026-12-19T10:00:01.000Z"}}"#
        )
    }

    fn user_text(item: &HistoryItem) -> Option<&str> {
        match item {
            HistoryItem::User { text, .. } => Some(text),
            _ => None,
        }
    }

    #[test]
    fn history_keeps_last_page_and_paginates_to_beginning() {
        let path = temp_history_path("long");
        let total = HISTORY_PAGE_ITEMS + 5;
        let mut content = String::new();
        for index in 0..total {
            content.push_str(&user_line(&format!("msg-{index}")));
            content.push('\n');
        }
        fs::write(&path, content).unwrap();
        let history = parse_session_history_file_with_chunk(&path, 13, &MessageOrigins::default()).unwrap();
        assert_eq!(history.items.len(), HISTORY_PAGE_ITEMS);
        assert_eq!(user_text(&history.items[0]), Some("msg-5"));
        let last = format!("msg-{}", total - 1);
        assert_eq!(user_text(&history.items[HISTORY_PAGE_ITEMS - 1]), Some(last.as_str()));
        let cursor = history.earlier_offset.expect("курсор более ранней страницы");
        let earlier = parse_history_batch(&path, 13, &MessageOrigins::default(), Some(cursor), false).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(earlier.items.len(), 5);
        assert_eq!(user_text(&earlier.items[0]), Some("msg-0"));
        assert_eq!(user_text(&earlier.items[4]), Some("msg-4"));
        assert!(earlier.earlier_offset.is_none());
        assert!(earlier.context_used.is_none());
    }

    #[test]
    fn history_reads_context_from_last_call_and_keeps_order() {
        let path = temp_history_path("context");
        let content = [
            user_line("привет"),
            assistant_line("ответ", 100),
            r#"{"type":"progress","data":{"type":"text"}}"#.to_string(),
            user_line("еще"),
            assistant_line("ответ-2", 250),
        ]
        .join("\n");
        fs::write(&path, content).unwrap();
        let history = parse_session_history_file_with_chunk(&path, 7, &MessageOrigins::default()).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(history.context_used, Some(250));
        assert_eq!(history.context_model.as_deref(), Some("m"));
        assert_eq!(history.context_input, Some(250));
        assert_eq!(history.context_cache_read, Some(0));
        assert_eq!(history.context_cache_creation, Some(0));
        assert_eq!(history.items.len(), 4);
        assert_eq!(user_text(&history.items[0]), Some("привет"));
        assert!(history.items.iter().all(|item| match item {
            HistoryItem::User { timestamp_ms, .. }
            | HistoryItem::Assistant { timestamp_ms, .. }
            | HistoryItem::CommandOutput { timestamp_ms, .. }
            | HistoryItem::CompactSummary { timestamp_ms, .. }
            | HistoryItem::Thinking { timestamp_ms, .. }
            | HistoryItem::ToolUse { timestamp_ms, .. }
            | HistoryItem::ToolResult { timestamp_ms, .. } => timestamp_ms.is_some(),
        }));
    }

    #[test]
    fn history_keeps_compact_summary_as_own_kind_with_stats() {
        let path = temp_history_path("compact-summary");
        let summary_line = r#"{"type":"user","uuid":"u-summary","isCompactSummary":true,"isVisibleInTranscriptOnly":true,"timestamp":"2026-12-20T22:26:54.000Z","message":{"role":"user","content":"This session is being continued from a previous conversation that ran out of context.\n\nSummary:\n1. Дело"}}"#;
        let content = [
            user_line("до сжатия"),
            r#"{"type":"system","subtype":"compact_boundary","timestamp":"2026-12-20T22:26:53.000Z","compactMetadata":{"trigger":"manual","preTokens":711259,"postTokens":17937,"durationMs":26238}}"#.to_string(),
            summary_line.to_string(),
            user_line("после сжатия"),
        ]
        .join("\n");
        fs::write(&path, content).unwrap();
        let history = parse_session_history_file(&path, &MessageOrigins::default()).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(history.items.len(), 3);
        match &history.items[1] {
            HistoryItem::CompactSummary { text, compact_stats, timestamp_ms } => {
                assert!(text.starts_with("This session is being continued"));
                let stats = compact_stats.as_ref().expect("статистика сжатия");
                assert_eq!(stats.pre_tokens, Some(711259));
                assert_eq!(stats.post_tokens, Some(17937));
                assert_eq!(stats.duration_ms, Some(26238));
                assert!(timestamp_ms.is_some());
            }
            other => panic!("ожидался CompactSummary, получено {other:?}"),
        }
        let serialized = serde_json::to_value(&history.items[1]).unwrap();
        assert_eq!(serialized["kind"], "compact_summary");
        assert_eq!(serialized["compactStats"]["preTokens"], 711259);
        // Резюме не претендует на заголовок сессии.
        let parsed: Value = serde_json::from_str(summary_line).unwrap();
        assert_eq!(super::user_text(&parsed), None);
    }

    #[test]
    fn history_after_compact_reports_post_compact_context() {
        let path = temp_history_path("compact-context");
        let summary_line = r#"{"type":"user","uuid":"u-summary","isCompactSummary":true,"isVisibleInTranscriptOnly":true,"timestamp":"2026-12-21T00:13:55.075Z","message":{"role":"user","content":"This session is being continued from a previous conversation that ran out of context.\n\nSummary:\n1. Дело"}}"#;
        let content = [
            user_line("до сжатия"),
            assistant_line("ответ", 677298),
            r#"{"type":"system","subtype":"compact_boundary","timestamp":"2026-12-21T00:13:55.075Z","compactMetadata":{"trigger":"manual","preTokens":677298,"postTokens":13506,"durationMs":30643}}"#.to_string(),
            summary_line.to_string(),
            r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"<local-command-caveat>Caveat</local-command-caveat>"}}"#.to_string(),
            r#"{"type":"user","timestamp":"2026-12-21T00:13:24.433Z","message":{"role":"user","content":"<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>"}}"#.to_string(),
            r#"{"type":"user","timestamp":"2026-12-21T00:13:55.805Z","message":{"role":"user","content":"<local-command-stdout>Compacted Tip: You have access to Sonnet 1M with 5x more context</local-command-stdout>"}}"#.to_string(),
        ]
        .join("\n");
        fs::write(&path, content).unwrap();
        let history = parse_session_history_file(&path, &MessageOrigins::default()).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(history.context_used, Some(13506));
        assert_eq!(history.context_model.as_deref(), Some("m"));
        assert_eq!(history.context_input, None);
        assert_eq!(history.context_cache_read, None);
        assert_eq!(history.context_cache_creation, None);
    }

    #[test]
    fn history_after_compact_prefers_newer_model_call() {
        let path = temp_history_path("compact-newer");
        let content = [
            assistant_line("старый ответ", 677298),
            r#"{"type":"system","subtype":"compact_boundary","timestamp":"2026-12-21T00:13:55.075Z","compactMetadata":{"preTokens":677298,"postTokens":13506,"durationMs":30643}}"#.to_string(),
            assistant_line("новый ответ", 9000),
        ]
        .join("\n");
        fs::write(&path, content).unwrap();
        let history = parse_session_history_file(&path, &MessageOrigins::default()).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(history.context_used, Some(9000));
        assert_eq!(history.context_input, Some(9000));
    }

    #[test]
    fn compact_boundary_reads_both_metadata_spellings() {
        let camel: Value = serde_json::from_str(r#"{"type":"system","subtype":"compact_boundary","compactMetadata":{"preTokens":10,"postTokens":2,"durationMs":3}}"#).unwrap();
        let snake: Value = serde_json::from_str(r#"{"type":"system","subtype":"compact_boundary","compact_metadata":{"pre_tokens":10,"post_tokens":2,"duration_ms":3}}"#).unwrap();
        for line in [&camel, &snake] {
            let stats = compact_metadata_from_line(line).expect("статистика сжатия");
            assert_eq!(stats.pre_tokens, Some(10));
            assert_eq!(stats.post_tokens, Some(2));
            assert_eq!(stats.duration_ms, Some(3));
        }
    }

    #[test]
    fn history_local_command_output_keeps_its_own_kind_and_lines() {
        let path = temp_history_path("local-command");
        let line = r#"{"type":"system","subtype":"local_command","timestamp":"2026-12-19T23:50:31.561Z","content":"<local-command-stdout>Usage: /config key=value\n  language=<value>\n</local-command-stdout>"}"#;
        fs::write(&path, line).unwrap();
        let history = parse_session_history_file(&path, &MessageOrigins::default()).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(history.items.len(), 1);
        let serialized = serde_json::to_value(&history.items[0]).unwrap();
        assert_eq!(serialized["kind"], "command_output");
        match &history.items[0] {
            HistoryItem::CommandOutput { text, timestamp_ms } => {
                assert_eq!(text, "Usage: /config key=value\n  language=<value>");
                assert!(timestamp_ms.is_some());
            }
            other => panic!("ожидался CommandOutput, получено {other:?}"),
        }
    }

    #[test]
    fn history_keeps_image_only_user_message() {
        let path = temp_history_path("image-only");
        let line = r#"{"type":"user","timestamp":"2026-12-20T15:16:00.000Z","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"AAAA"}}]}}"#;
        fs::write(&path, line).unwrap();
        let history = parse_session_history_file(&path, &MessageOrigins::default()).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(history.items.len(), 1);
        match &history.items[0] {
            HistoryItem::User { text, images, timestamp_ms, .. } => {
                assert!(text.is_empty());
                assert_eq!(images.as_slice(), ["data:image/png;base64,AAAA"]);
                assert!(timestamp_ms.is_some());
            }
            other => panic!("ожидался User, получено {other:?}"),
        }
    }

    #[test]
    fn history_keeps_image_with_caption_and_skips_tool_results_only() {
        let path = temp_history_path("image-caption");
        let content = [
            r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"смотри"},{"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"BBBB"}}]}}"#.to_string(),
            r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#.to_string(),
        ]
        .join("\n");
        fs::write(&path, content).unwrap();
        let history = parse_session_history_file(&path, &MessageOrigins::default()).unwrap();
        let _ = fs::remove_file(&path);
        assert_eq!(history.items.len(), 2);
        match &history.items[0] {
            HistoryItem::User { text, images, .. } => {
                assert_eq!(text, "смотри");
                assert_eq!(images.as_slice(), ["data:image/jpeg;base64,BBBB"]);
            }
            other => panic!("ожидался User, получено {other:?}"),
        }
        // Строка из одних tool_result не превращается в пустой пузырь пользователя.
        assert!(matches!(&history.items[1], HistoryItem::ToolResult { .. }));
    }

    #[test]
    fn history_attaches_remote_origin_by_uuid() {
        let path = temp_history_path("origin");
        let content = [
            r#"{"type":"user","uuid":"u-remote-1","timestamp":"2026-12-20T15:16:00.000Z","message":{"role":"user","content":"привет с телефона"}}"#.to_string(),
            r#"{"type":"user","uuid":"u-local-1","message":{"role":"user","content":"с компьютера"}}"#.to_string(),
        ]
        .join("\n");
        fs::write(&path, content).unwrap();
        let origins = MessageOrigins::default();
        origins.record(
            "u-remote-1",
            crate::models::MessageOrigin { ip: "192.168.0.196".to_string(), user_agent: "Chrome".to_string() },
        );
        let history = parse_session_history_file(&path, &origins).unwrap();
        let _ = fs::remove_file(&path);
        match &history.items[0] {
            HistoryItem::User { origin: Some(origin), uuid, .. } => {
                assert_eq!(origin.ip, "192.168.0.196");
                assert_eq!(uuid.as_deref(), Some("u-remote-1"));
            }
            other => panic!("ожидался User с origin, получено {other:?}"),
        }
        // Локальное сообщение без записи в origins метки не получает.
        assert!(matches!(
            &history.items[1],
            HistoryItem::User { origin: None, uuid: Some(uuid), .. } if uuid == "u-local-1"
        ));
    }

    #[test]
    fn declared_line_type_ignores_nested_type_fields() {
        let nested = br#"{"message":{"type":"message","content":[{"type":"text","text":"\"type\":\"user\""}]},"type":"assistant"}"#;
        assert_eq!(declared_line_type(nested), Some("assistant"));
        assert_eq!(declared_line_type(br#"{"type" : "user"}"#), Some("user"));
        assert_eq!(declared_line_type(b"not a json line"), None);
        assert_eq!(declared_line_type(br#"{"value":"type","other":1}"#), None);
    }

    #[test]
    fn meta_prefers_custom_title_and_finds_it_in_tail() {
        let path = temp_history_path("meta-title");
        let mut content = String::new();
        content.push_str(&user_line("Первый вопрос"));
        content.push('\n');
        content.push_str("{\"type\":\"ai-title\",\"aiTitle\":\"Авто имя\"}\n");
        content.push_str("{\"type\":\"custom-title\",\"customTitle\":\"Ручное имя\"}\n");
        fs::write(&path, content).unwrap();
        let meta = parse_meta(&path, 1).unwrap();
        assert_eq!(meta.title, "Ручное имя");
        // /rename, дописанный в хвост длинного транскрипта, тоже учитывается.
        let mut tail = String::new();
        tail.push_str(&user_line("Длинная сессия"));
        tail.push('\n');
        for _ in 0..(META_SCAN_LINES + 5) {
            tail.push_str("{\"type\":\"progress\"}\n");
        }
        tail.push_str("{\"type\":\"custom-title\",\"customTitle\":\"Хвостовое имя\"}\n");
        fs::write(&path, tail).unwrap();
        let meta = parse_meta(&path, 2).unwrap();
        assert_eq!(meta.title, "Хвостовое имя");
        let _ = fs::remove_file(&path);
    }
}
