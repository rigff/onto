//! Открытие каталога сессии в системном файловом менеджере: Проводник
//! Windows, Finder на macOS, файловый менеджер по умолчанию на Linux.

use std::path::Path;
use std::process::{Command, Stdio};

/// Открывает существующий каталог в файловом менеджере системы.
#[tauri::command]
pub fn open_in_explorer(path: String) -> Result<(), String> {
    let path = path.trim();
    if path.is_empty() || !Path::new(path).is_dir() {
        return Err("Каталог не найден".to_string());
    }
    spawn_file_manager(path)
}

#[cfg(windows)]
fn spawn_file_manager(path: &str) -> Result<(), String> {
    // explorer.exe понимает только обратные слеши; ненулевой код возврата у
    // него обычное дело, поэтому ошибку ловим только на запуске процесса.
    let native_path = path.replace('/', "\\");
    Command::new("explorer")
        .arg(native_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Не удалось открыть проводник: {error}"))
}

#[cfg(target_os = "macos")]
fn spawn_file_manager(path: &str) -> Result<(), String> {
    Command::new("open")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Не удалось открыть Finder: {error}"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn spawn_file_manager(path: &str) -> Result<(), String> {
    Command::new("xdg-open")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Не удалось открыть файловый менеджер: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_missing_directory() {
        assert!(open_in_explorer("   ".to_string()).is_err());
        assert!(open_in_explorer("D:/onto-definitely-missing-dir-xyz".to_string()).is_err());
    }
}
