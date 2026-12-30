//! Память проекта (B7): чтение и правка CLAUDE.md / AGENTS.md в папке
//! проекта и глобального ~/.claude/CLAUDE.md без выхода из Onto.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

const MAX_MEMORY_CHARS: usize = 200_000;

/// Какой файл памяти открыт: папка проекта или глобальный ~/.claude.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryTarget {
    /// Папка проекта; для глобального файла не нужна.
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub global: bool,
    /// CLAUDE.md или AGENTS.md.
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryFile {
    pub path: String,
    pub exists: bool,
    pub content: String,
    pub modified_ms: Option<i64>,
}

pub fn read_memory(target: &MemoryTarget) -> Result<MemoryFile, String> {
    let path = resolve_path(target)?;
    read_path(&path)
}

pub fn write_memory(target: &MemoryTarget, content: &str) -> Result<MemoryFile, String> {
    let path = resolve_path(target)?;
    write_path(&path, content)?;
    read_path(&path)
}

/// Куда ведет цель: только два разрешенных имени и только известные папки.
fn resolve_path(target: &MemoryTarget) -> Result<PathBuf, String> {
    let name = target.name.trim();
    if name != "CLAUDE.md" && name != "AGENTS.md" {
        return Err("Память проекта: допустимы только CLAUDE.md и AGENTS.md".to_string());
    }
    if target.global {
        if name != "CLAUDE.md" {
            return Err("Глобально поддерживается только ~/.claude/CLAUDE.md".to_string());
        }
        return Ok(crate::claude::session_store::config_dir().join("CLAUDE.md"));
    }
    let cwd = target.cwd.as_deref().map(str::trim).unwrap_or("");
    if cwd.is_empty() {
        return Err("Укажите папку проекта для памяти".to_string());
    }
    let directory = PathBuf::from(cwd);
    if !directory.is_dir() {
        return Err("Папка проекта не найдена".to_string());
    }
    Ok(directory.join(name))
}

fn read_path(path: &Path) -> Result<MemoryFile, String> {
    let metadata = fs::metadata(path).ok();
    let modified_ms = metadata
        .as_ref()
        .and_then(|info| info.modified().ok())
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64);
    let content = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        // Нечитаемый файл (например, кодировка cp1251) нельзя показывать
        // пустым: сохранение из редактора затерло бы оригинал.
        Err(error) => {
            return Err(format!(
                "Не удалось прочитать файл памяти (возможно, кодировка не UTF-8): {error}"
            ))
        }
    };
    Ok(MemoryFile {
        path: path.to_string_lossy().to_string(),
        exists: metadata.is_some(),
        content,
        modified_ms,
    })
}

fn write_path(path: &Path, content: &str) -> Result<(), String> {
    if content.chars().count() > MAX_MEMORY_CHARS {
        return Err("Файл памяти слишком большой: предел 200 000 символов".to_string());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Не удалось создать папку памяти: {error}"))?;
    }
    fs::write(path, content).map_err(|error| format!("Не удалось сохранить файл памяти: {error}"))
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
        let dir = std::env::temp_dir().join(format!("onto-memory-{name}-{}-{unique}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn non_utf8_memory_file_is_an_error_not_empty_text() {
        let dir = temp_dir("non-utf8");
        let path = dir.join("CLAUDE.md");
        // "Привет" в cp1251: файл есть, но как UTF-8 не читается.
        fs::write(&path, [0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2]).unwrap();
        let target = MemoryTarget {
            cwd: Some(dir.to_string_lossy().to_string()),
            global: false,
            name: "CLAUDE.md".to_string(),
        };
        let result = read_memory(&target);
        assert!(result.is_err());
        // Оригинал не затёрт попыткой чтения.
        assert_eq!(fs::read(&path).unwrap().len(), 6);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_and_writes_project_claude_and_agents() {
        let dir = temp_dir("project");
        let target = MemoryTarget {
            cwd: Some(dir.to_string_lossy().to_string()),
            global: false,
            name: "CLAUDE.md".to_string(),
        };
        let missing = read_memory(&target).unwrap();
        assert!(!missing.exists);
        assert!(missing.content.is_empty());
        let saved = write_memory(&target, "# Память\n\n- решили хранить пароль в менеджере").unwrap();
        assert!(saved.exists);
        assert_eq!(saved.content, "# Память\n\n- решили хранить пароль в менеджере");
        assert!(saved.modified_ms.is_some());
        assert!(saved.path.ends_with("CLAUDE.md"));
        let agents = write_memory(
            &MemoryTarget {
                cwd: Some(dir.to_string_lossy().to_string()),
                global: false,
                name: "AGENTS.md".to_string(),
            },
            "Инструкции агентам",
        )
        .unwrap();
        assert!(agents.exists);
        assert_eq!(read_memory(&MemoryTarget {
            cwd: Some(dir.to_string_lossy().to_string()),
            global: false,
            name: "AGENTS.md".to_string(),
        })
        .unwrap()
        .content, "Инструкции агентам");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_bad_names_missing_folder_and_huge_content() {
        let bad_name = MemoryTarget {
            cwd: Some(std::env::temp_dir().to_string_lossy().to_string()),
            global: false,
            name: "../secret.txt".to_string(),
        };
        assert!(read_memory(&bad_name).is_err());
        let missing_folder = MemoryTarget {
            cwd: Some("Z:/no/such/folder/onto-missing".to_string()),
            global: false,
            name: "CLAUDE.md".to_string(),
        };
        assert!(read_memory(&missing_folder).is_err());
        let dir = temp_dir("huge");
        let target = MemoryTarget {
            cwd: Some(dir.to_string_lossy().to_string()),
            global: false,
            name: "CLAUDE.md".to_string(),
        };
        let huge = "x".repeat(MAX_MEMORY_CHARS + 1);
        assert!(write_memory(&target, &huge).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn global_target_resolves_to_config_dir_claude_only() {
        let global = MemoryTarget {
            cwd: None,
            global: true,
            name: "CLAUDE.md".to_string(),
        };
        let resolved = resolve_path(&global).unwrap();
        assert_eq!(
            resolved,
            crate::claude::session_store::config_dir().join("CLAUDE.md")
        );
        let agents = MemoryTarget {
            cwd: None,
            global: true,
            name: "AGENTS.md".to_string(),
        };
        assert!(resolve_path(&agents).is_err());
    }
}
