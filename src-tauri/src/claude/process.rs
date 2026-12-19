//! Запуск и остановка процесса claude: все различия ОС собраны здесь.
//! Windows: claude - .cmd-шим (запуск через cmd, остановка taskkill).
//! Unix: бинарник ищется по PATH и типичным каталогам установки, процесс
//! стартует в своей группе, чтобы остановка била и его bash-детей.

use std::process::{Child, Command, Stdio};

/// Запускает claude с аргументами в каталоге cwd; потоки - каналы протокола.
pub fn spawn_claude(cwd: &str, args: &[String]) -> std::io::Result<Child> {
    let mut command = claude_command(args);
    command
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Своя группа процессов: kill_process_tree гасит всю группу разом.
        command.process_group(0);
    }
    hide_console(&mut command).spawn()
}

/// Останавливает процесс вместе со всеми дочерними процессами.
pub fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut kill = Command::new("taskkill");
        kill.args(["/PID", &pid.to_string(), "/T", "/F"]);
        let _ = hide_console(&mut kill).output();
    }
    #[cfg(unix)]
    {
        // Отрицательный pid в kill - вся группа процесса (см. process_group).
        let group_killed = unsafe { libc::kill(-(pid as i32), libc::SIGKILL) } == 0;
        if !group_killed {
            unsafe { libc::kill(pid as i32, libc::SIGKILL) };
        }
    }
}

#[cfg(windows)]
fn claude_command(args: &[String]) -> Command {
    // claude на Windows - это .cmd-шим; запускаем через cmd, чтобы
    // std::process нашел пакетный файл по PATH.
    let mut command = Command::new("cmd");
    command.arg("/C").arg("claude").args(args);
    command
}

#[cfg(unix)]
fn claude_command(args: &[String]) -> Command {
    let directories = unix_search_directories();
    let binary = directories
        .iter()
        .map(|directory| directory.join("claude"))
        .find(|candidate| is_executable(candidate))
        .unwrap_or_else(|| std::path::PathBuf::from("claude"));
    let mut command = Command::new(binary);
    command.args(args);
    // Finder запускает .app с урезанным PATH: добавляем типичные каталоги,
    // чтобы claude и его bash-инструменты находили homebrew и локальные утилиты.
    if let Ok(path) = std::env::join_paths(&directories) {
        command.env("PATH", path);
    }
    command
}

/// Каталоги поиска claude: PATH процесса плюс места установки CLI и пакетных
/// менеджеров, которых нет в PATH при запуске приложения из Finder.
#[cfg(unix)]
fn unix_search_directories() -> Vec<std::path::PathBuf> {
    let mut directories: Vec<std::path::PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    let mut preferred = vec![
        std::path::PathBuf::from("/opt/homebrew/bin"),
        std::path::PathBuf::from("/usr/local/bin"),
    ];
    if let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
        preferred.push(home.join(".local/bin"));
        preferred.push(home.join(".npm-global/bin"));
        preferred.push(home.join(".bun/bin"));
        preferred.push(home.join(".volta/bin"));
    }
    for directory in preferred {
        if !directories.contains(&directory) {
            directories.push(directory);
        }
    }
    directories
}

#[cfg(unix)]
fn is_executable(path: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.is_file()
        && path
            .metadata()
            .map(|metadata| metadata.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
}

/// Прячет консольное окно дочернего процесса: приложение - GUI и своей
/// консоли не имеет, поэтому cmd без флага открыл бы новое окно терминала
/// на каждый запуск.
#[cfg(windows)]
pub(crate) fn hide_console(command: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW)
}

#[cfg(not(windows))]
pub(crate) fn hide_console(command: &mut Command) -> &mut Command {
    command
}
