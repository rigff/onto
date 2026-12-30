//! Ночная смена (B10): очередь задач в markdown-файле папки проекта.
//! Читает и сохраняет `.onto-night.md` (чек-лист "- [ ] задача") и отдает
//! задачи для инструкции автопилоту. Правится только этот файл в cwd:
//! путь не приходит снаружи, его не подменить чужой папкой.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const NIGHT_QUEUE_FILE: &str = ".onto-night.md";
pub const NIGHT_QUEUE_MAX_CHARS: usize = 50_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NightTask {
    pub text: String,
    /// Выполнена: отмечена как "- [x]" в файле очереди.
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NightQueue {
    pub path: String,
    /// Файл очереди уже существует в папке.
    pub exists: bool,
    /// Исходный markdown: редактируется в диалоге как есть.
    pub raw: String,
    pub tasks: Vec<NightTask>,
}

/// Файл очереди в папке сессии; папка обязана существовать.
fn queue_path(cwd: &str) -> Result<PathBuf, String> {
    let folder = Path::new(cwd);
    if cwd.trim().is_empty() || !folder.is_dir() {
        return Err("Папка сессии не найдена".to_string());
    }
    Ok(folder.join(NIGHT_QUEUE_FILE))
}

/// Задачи из чек-листа: строки "- [ ] текст" и "- [x] текст" (маркер
/// списка - дефис или звездочка). Остальные строки - заголовки и пояснения -
/// в задачи не попадают, но в файле сохраняются как есть.
pub fn parse_queue(raw: &str) -> Vec<NightTask> {
    let mut tasks = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim_start();
        let Some(item) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
        else {
            continue;
        };
        let item = item.trim_start();
        let (text, done) = if let Some(text) = item.strip_prefix("[ ]") {
            (text, false)
        } else if let Some(text) = item.strip_prefix("[x]").or_else(|| item.strip_prefix("[X]")) {
            (text, true)
        } else {
            continue;
        };
        let text: String = text.trim().chars().take(500).collect();
        if text.is_empty() {
            continue;
        }
        tasks.push(NightTask { text, done });
    }
    tasks
}

/// Читает очередь из папки; отсутствующий файл - пустая очередь, а не ошибка.
pub fn read_queue(cwd: &str) -> Result<NightQueue, String> {
    let path = queue_path(cwd)?;
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(format!("Не удалось прочитать очередь: {error}")),
    };
    Ok(NightQueue {
        exists: path.is_file(),
        path: path.to_string_lossy().to_string(),
        tasks: parse_queue(&raw),
        raw,
    })
}

/// Сохраняет markdown очереди в папку сессии и возвращает разобранные задачи.
pub fn write_queue(cwd: &str, text: &str) -> Result<NightQueue, String> {
    if text.chars().count() > NIGHT_QUEUE_MAX_CHARS {
        return Err(format!("Очередь длиннее {NIGHT_QUEUE_MAX_CHARS} символов"));
    }
    let path = queue_path(cwd)?;
    let normalized = text.replace("\r\n", "\n");
    fs::write(&path, &normalized).map_err(|error| format!("Не удалось сохранить очередь: {error}"))?;
    Ok(NightQueue {
        exists: true,
        path: path.to_string_lossy().to_string(),
        tasks: parse_queue(&normalized),
        raw: normalized,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("onto-night-{name}-{}-{unique}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_checklist_and_skips_prose() {
        let raw = "# Ночная смена\n\nПояснение к очереди.\n- [ ] Починить сборку\n  - [x] Обновить README\n* [X] Добавить тесты\n- [ ] \n- обычный пункт\n1. нумерованный\n";
        let tasks = parse_queue(raw);
        assert_eq!(
            tasks,
            vec![
                NightTask { text: "Починить сборку".into(), done: false },
                NightTask { text: "Обновить README".into(), done: true },
                NightTask { text: "Добавить тесты".into(), done: true },
            ]
        );
    }

    #[test]
    fn missing_queue_reads_as_empty() {
        let dir = temp_dir("empty");
        let queue = read_queue(&dir.to_string_lossy()).unwrap();
        assert!(!queue.exists);
        assert!(queue.raw.is_empty());
        assert!(queue.tasks.is_empty());
        assert!(queue.path.ends_with(NIGHT_QUEUE_FILE));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_then_read_roundtrip_normalizes_line_endings() {
        let dir = temp_dir("roundtrip");
        let cwd = dir.to_string_lossy().to_string();
        let written = write_queue(&cwd, "# План\r\n- [ ] Задача раз\r\n- [x] Задача два\r\n").unwrap();
        assert!(written.exists);
        assert_eq!(written.tasks.len(), 2);
        assert!(!written.raw.contains('\r'));
        let read = read_queue(&cwd).unwrap();
        assert_eq!(read.raw, written.raw);
        assert_eq!(read.tasks, written.tasks);
        assert!(dir.join(NIGHT_QUEUE_FILE).is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_missing_folder_and_oversized_queue() {
        let dir = temp_dir("validate");
        let cwd = dir.to_string_lossy().to_string();
        assert!(read_queue(&dir.join("nope").to_string_lossy()).is_err());
        assert!(write_queue("", "- [ ] x").is_err());
        let huge = "x".repeat(NIGHT_QUEUE_MAX_CHARS + 1);
        assert!(write_queue(&cwd, &huge).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
