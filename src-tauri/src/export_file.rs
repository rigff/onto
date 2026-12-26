//! Сохранение текстового экспорта (например, сессии в Markdown) в файл,
//! путь к которому выбран пользователем в системном диалоге.

use std::path::Path;

/// Пишет текст в файл как есть. Пустой путь - ошибка: диалог мог вернуть
/// пустую строку, и молча создавать файл в текущем каталоге нельзя.
pub fn write_text_file(path: &str, contents: &str) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("Путь файла не указан".to_string());
    }
    std::fs::write(Path::new(path), contents.as_bytes())
        .map_err(|error| format!("Не удалось сохранить файл: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_text_to_file() {
        let mut path = std::env::temp_dir();
        path.push(format!("onto-export-test-{}.md", std::process::id()));
        let path_text = path.to_str().expect("путь во временном каталоге");
        write_text_file(path_text, "# Заголовок\nтекст").expect("запись прошла");
        let written = std::fs::read_to_string(&path).expect("файл читается");
        let _ = std::fs::remove_file(&path);
        assert_eq!(written, "# Заголовок\nтекст");
    }

    #[test]
    fn rejects_empty_path() {
        assert!(write_text_file("  ", "текст").is_err());
    }
}
