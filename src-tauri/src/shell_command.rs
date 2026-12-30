//! Локальные shell-команды из строки ввода с префиксом "!": выполняются в
//! каталоге сессии без участия модели, вывод возвращается в ленту чата.

use std::process::{Command, Stdio};

use serde::Serialize;

/// Предел вывода на каждый поток: длинные логи не должны раздувать
/// состояние чата и IPC.
const MAX_STREAM_CHARS: usize = 16_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellCommandResult {
    pub stdout: String,
    pub stderr: String,
    /// Код возврата; None - процесс убит сигналом.
    pub exit_code: Option<i32>,
}

/// Выполняет команду в cwd; блокирующее ожидание уходит в отдельный поток.
pub async fn run_shell_command(cwd: String, command: String) -> Result<ShellCommandResult, String> {
    let command = command.trim().to_string();
    if command.is_empty() {
        return Err("Пустая команда".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || run_blocking(&cwd, &command))
        .await
        .map_err(|error| error.to_string())?
}

/// Синхронный запуск команды для фоновых потоков вне async-рантайма
/// (проверки после хода автопилота).
pub(crate) fn run_shell_command_blocking(
    cwd: &str,
    command: &str,
) -> Result<ShellCommandResult, String> {
    let command = command.trim();
    if command.is_empty() {
        return Err("Пустая команда".to_string());
    }
    run_blocking(cwd, command)
}

fn run_blocking(cwd: &str, command: &str) -> Result<ShellCommandResult, String> {
    let mut shell = shell_command(command);
    shell
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let output = shell
        .output()
        .map_err(|error| format!("Не удалось выполнить команду: {error}"))?;
    Ok(ShellCommandResult {
        stdout: truncate(&decode_output(&output.stdout)),
        stderr: truncate(&decode_output(&output.stderr)),
        exit_code: output.status.code(),
    })
}

/// UTF-8 от git, bash и современных утилит; консольные программы Windows
/// (ping, ipconfig, tasklist и прочие) пишут в OEM-кодировке системы, поэтому
/// невалидный UTF-8 на Windows перекодируем из OEM, а не теряем в кракозябрах.
#[cfg(windows)]
fn decode_output(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => codepage::decode_oem(bytes).unwrap_or_else(|| String::from_utf8_lossy(bytes).into_owned()),
    }
}

#[cfg(not(windows))]
fn decode_output(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

#[cfg(windows)]
mod codepage {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetOEMCP() -> u32;
        fn MultiByteToWideChar(
            code_page: u32,
            flags: u32,
            multi_byte: *const u8,
            multi_byte_length: i32,
            wide_char: *mut u16,
            wide_char_length: i32,
        ) -> i32;
    }

    pub fn oem_code_page() -> u32 {
        unsafe { GetOEMCP() }
    }

    /// Перекодирует байты из OEM-кодировки системы в строку UTF-8.
    pub fn decode_oem(bytes: &[u8]) -> Option<String> {
        if bytes.is_empty() {
            return Some(String::new());
        }
        let length = i32::try_from(bytes.len()).ok()?;
        let code_page = oem_code_page();
        let needed = unsafe { MultiByteToWideChar(code_page, 0, bytes.as_ptr(), length, std::ptr::null_mut(), 0) };
        if needed <= 0 {
            return None;
        }
        let mut wide = vec![0u16; needed as usize];
        let written =
            unsafe { MultiByteToWideChar(code_page, 0, bytes.as_ptr(), length, wide.as_mut_ptr(), needed) };
        if written <= 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&wide[..written as usize]))
    }
}

fn truncate(text: &str) -> String {
    if text.len() <= MAX_STREAM_CHARS {
        return text.to_string();
    }
    let head: String = text.chars().take(MAX_STREAM_CHARS).collect();
    format!("{head}\n... вывод обрезан")
}

/// Windows: сначала Git Bash (как в Claude Code и терминале), иначе cmd.
#[cfg(windows)]
fn shell_command(command: &str) -> Command {
    let mut shell = match find_bash() {
        Some(bash) => {
            let mut bash_command = Command::new(bash);
            bash_command.arg("-c").arg(command);
            bash_command
        }
        None => {
            let mut cmd_command = Command::new("cmd");
            cmd_command.arg("/C").arg(command);
            cmd_command
        }
    };
    crate::claude::process::hide_console(&mut shell);
    shell
}

/// Git Bash ставится в стандартные каталоги, а его bin может не быть в PATH
/// GUI-приложения; путь можно задать и переменной CLAUDE_CODE_GIT_BASH_PATH.
#[cfg(windows)]
fn find_bash() -> Option<std::path::PathBuf> {
    if let Some(path) = std::env::var_os("CLAUDE_CODE_GIT_BASH_PATH") {
        let candidate = std::path::PathBuf::from(path);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let mut candidates = vec![
        std::path::PathBuf::from(r"C:\Program Files\Git\bin\bash.exe"),
        std::path::PathBuf::from(r"C:\Program Files\Git\usr\bin\bash.exe"),
        std::path::PathBuf::from(r"C:\Program Files (x86)\Git\bin\bash.exe"),
        std::path::PathBuf::from(r"C:\Program Files (x86)\Git\usr\bin\bash.exe"),
    ];
    if let Some(path) = std::env::var_os("PATH") {
        for directory in std::env::split_paths(&path) {
            candidates.push(directory.join("bash.exe"));
        }
    }
    candidates.into_iter().find(|candidate| candidate.is_file())
}

/// Unix: логин-шелл пользователя (подхватывает PATH из профиля), иначе bash.
#[cfg(unix)]
fn shell_command(command: &str) -> Command {
    let user_shell = std::env::var("SHELL").unwrap_or_default();
    let shell_path = if !user_shell.trim().is_empty() && std::path::Path::new(&user_shell).is_file() {
        user_shell
    } else if std::path::Path::new("/bin/bash").is_file() {
        "/bin/bash".to_string()
    } else {
        "/bin/sh".to_string()
    };
    let mut shell = Command::new(shell_path);
    shell.arg("-lc").arg(command);
    shell
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_command_in_cwd() {
        let cwd = std::env::temp_dir();
        let result = run_blocking(&cwd.to_string_lossy(), "echo hello-from-shell").unwrap();
        assert_eq!(result.exit_code, Some(0));
        assert_eq!(result.stdout.trim(), "hello-from-shell");
        assert!(result.stderr.is_empty());
    }

    #[test]
    fn reports_exit_code_and_stderr() {
        let cwd = std::env::temp_dir();
        let result = run_blocking(&cwd.to_string_lossy(), "echo oops 1>&2; exit 3").unwrap();
        assert_eq!(result.exit_code, Some(3));
        assert_eq!(result.stderr.trim(), "oops");
    }

    #[test]
    fn truncates_huge_output() {
        let huge = "x".repeat(MAX_STREAM_CHARS + 10);
        let truncated = truncate(&huge);
        assert!(truncated.ends_with("... вывод обрезан"));
        assert!(truncated.chars().count() < MAX_STREAM_CHARS + 30);
    }

    #[cfg(windows)]
    #[test]
    fn decodes_oem_cyrillic() {
        // На английской Windows OEM-кодировка другая: проверяем только cp866.
        if codepage::oem_code_page() != 866 {
            return;
        }
        let bytes = [0x8F, 0xE0, 0xA8, 0xA2, 0xA5, 0xE2];
        assert_eq!(decode_output(&bytes), "Привет");
    }
}
