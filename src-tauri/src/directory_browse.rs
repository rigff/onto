//! Просмотр каталогов для веб-клиента: у браузера на телефоне нет доступа
//! к путям машины, поэтому папку проекта выбираем через список каталогов,
//! который отдает само приложение.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::claude::session_store;

/// Каталог в списке выбора папки: имя и полный путь.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntry {
    pub name: String,
    pub path: String,
}

/// Содержимое одного каталога для диалога выбора рабочей папки.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub path: String,
    /// Родительский каталог; None - корень диска.
    pub parent: Option<String>,
    pub directories: Vec<DirectoryEntry>,
}

/// Список подкаталогов; пустой путь - домашний каталог пользователя.
#[tauri::command]
pub async fn list_directories(path: Option<String>) -> Result<DirectoryListing, String> {
    tauri::async_runtime::spawn_blocking(move || list_blocking(path.as_deref()))
        .await
        .map_err(|error| error.to_string())?
}

fn list_blocking(path: Option<&str>) -> Result<DirectoryListing, String> {
    let requested = match path.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => PathBuf::from(value),
        None => session_store::home_dir().ok_or("Не удалось определить домашний каталог")?,
    };
    let root = requested
        .canonicalize()
        .map_err(|error| format!("Каталог не найден: {error}"))?;
    if !root.is_dir() {
        return Err("Это не каталог".to_string());
    }
    let entries = std::fs::read_dir(&root)
        .map_err(|error| format!("Не удалось прочитать каталог: {error}"))?;
    let mut directories: Vec<DirectoryEntry> = Vec::new();
    for entry in entries.flatten() {
        let is_directory = entry.path().is_dir();
        if !is_directory {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let path = normalized_path(&root.join(&name));
        directories.push(DirectoryEntry { name, path });
    }
    directories.sort_by(|left, right| {
        left.name
            .to_lowercase()
            .cmp(&right.name.to_lowercase())
    });
    Ok(DirectoryListing {
        path: normalized_path(&root),
        parent: root.parent().map(normalized_path),
        directories,
    })
}

/// Путь для показа и передачи обратно в команды: canonicalize на Windows
/// добавляет префикс \\?\, который пользователю видеть незачем.
fn normalized_path(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    #[cfg(windows)]
    if let Some(stripped) = text.strip_prefix(r"\\?\") {
        return stripped.to_string();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_only_subdirectories_and_strips_windows_prefix() {
        let root = std::env::temp_dir().join(format!("onto-browse-{}", std::process::id()));
        std::fs::create_dir_all(root.join("beta")).unwrap();
        std::fs::create_dir_all(root.join("Alpha")).unwrap();
        std::fs::write(root.join("file.txt"), "x").unwrap();
        let listing = list_blocking(Some(&root.to_string_lossy())).unwrap();
        let names: Vec<&str> = listing.directories.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "beta"]);
        assert!(!listing.path.starts_with(r"\\?\"));
        assert!(listing.directories.iter().all(|entry| !entry.path.starts_with(r"\\?\")));
        assert!(list_blocking(Some("D:/onto-definitely-missing-xyz")).is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
