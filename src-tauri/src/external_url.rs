//! Открытие внешних ссылок браузером по умолчанию: WebView не должен уходить
//! со страницы приложения по клику на ссылку в чате.

/// Разрешенные схемы: веб, почта и ссылки редактора VS Code (vscode://file/...).
/// file:, javascript: и прочее не открываем.
const ALLOWED_SCHEMES: [&str; 4] = ["http://", "https://", "mailto:", "vscode://"];

/// Открывает ссылку системным обработчиком по умолчанию.
pub fn open_external_url(url: String) -> Result<(), String> {
    let url = url.trim();
    if !has_allowed_scheme(url) || url.chars().any(char::is_control) {
        return Err("Недопустимая ссылка".to_string());
    }
    platform::open(url)
}

/// Открывает существующий локальный файл приложением по умолчанию (редактор,
/// просмотрщик). Путь проверяется: это не URL и не каталог.
pub fn open_local_file(path: String) -> Result<(), String> {
    let path = path.trim();
    if path.is_empty()
        || path.chars().any(char::is_control)
        || !std::path::Path::new(path).is_file()
    {
        return Err("Файл не найден".to_string());
    }
    platform::open(path).map_err(|_| "Не удалось открыть файл".to_string())
}

fn has_allowed_scheme(url: &str) -> bool {
    ALLOWED_SCHEMES.iter().any(|scheme| {
        url.len() > scheme.len()
            && url
                .get(..scheme.len())
                .is_some_and(|prefix| prefix.eq_ignore_ascii_case(scheme))
    })
}

#[cfg(target_os = "windows")]
mod platform {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            window: *mut core::ffi::c_void,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show_command: i32,
        ) -> *mut core::ffi::c_void;
    }

    /// ShellExecuteW с глаголом open открывает ссылку в браузере по умолчанию
    /// без промежуточной оболочки cmd и ее проблем с экранированием.
    pub fn open(url: &str) -> Result<(), String> {
        let file = wide(url);
        let operation = wide("open");
        // Все, что меньше 32, - код ошибки ShellExecute.
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                operation.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if (result as usize) <= 32 {
            return Err("Не удалось открыть ссылку".to_string());
        }
        Ok(())
    }

    fn wide(text: &str) -> Vec<u16> {
        OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect()
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::process::{Command, Stdio};

    pub fn open(url: &str) -> Result<(), String> {
        Command::new("open")
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("Не удалось открыть ссылку: {error}"))
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod platform {
    use std::process::{Command, Stdio};

    pub fn open(url: &str) -> Result<(), String> {
        Command::new("xdg-open")
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("Не удалось открыть ссылку: {error}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_local_file_rejects_missing_and_control_chars() {
        assert!(open_local_file("   ".to_string()).is_err());
        assert!(open_local_file("D:/onto-definitely-missing-file-xyz.txt".to_string()).is_err());
        assert!(open_local_file("bad\npath".to_string()).is_err());
    }

    #[test]
    fn allows_editor_scheme_and_rejects_others() {
        assert!(has_allowed_scheme("vscode://file/c:/work/onto/src/App.vue:10"));
        assert!(has_allowed_scheme("vscode://file/Users/onto/src/App.vue:10"));
        assert!(has_allowed_scheme("https://example.com"));
        assert!(!has_allowed_scheme("file:///etc/passwd"));
        assert!(!has_allowed_scheme("javascript:alert(1)"));
        assert!(!has_allowed_scheme("vscode://"));
    }
}
