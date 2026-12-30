//! Теневой git-репозиторий снимков папки сессии: свой GIT_DIR в данных
//! приложения, рабочим деревом служит папка сессии. Git пользователя и
//! его .git не затрагиваются: снимки живут отдельной веткой refs/onto.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use crate::claude::process::hide_console;

/// Ветка снимков в теневом репозитории.
pub(crate) const CHECKPOINT_REF: &str = "refs/onto/checkpoints";
const CHECKPOINT_AUTHOR: &str = "Onto";
const CHECKPOINT_EMAIL: &str = "onto@local";

/// Теневой репозиторий одной рабочей папки. Все операции с ним идут под
/// общим мьютексом вызывающего кода: временный индекс один на папку.
pub(crate) struct Shadow {
    repository_dir: PathBuf,
    work_dir: PathBuf,
    temp_index: PathBuf,
}

impl Shadow {
    /// Открывает репозиторий снимков папки, создавая его при первом обращении.
    pub(crate) fn open(data_dir: &Path, cwd: &str) -> Result<Shadow, String> {
        let work_dir = validate_work_dir(cwd)?;
        let base_dir = checkpoint_base_dir(data_dir, cwd);
        let repository_dir = base_dir.join("repo.git");
        if !repository_dir.join("HEAD").is_file() {
            initialize_repository(&base_dir, &repository_dir)?;
        }
        Ok(Shadow {
            repository_dir,
            work_dir,
            temp_index: base_dir.join("tmp-index"),
        })
    }

    /// Открывает уже существующий репозиторий снимков, не создавая новый:
    /// для чтения списка и плана отката незачем заводить пустой репозиторий.
    pub(crate) fn existing(data_dir: &Path, cwd: &str) -> Option<Shadow> {
        let work_dir = validate_work_dir(cwd).ok()?;
        let base_dir = checkpoint_base_dir(data_dir, cwd);
        let repository_dir = base_dir.join("repo.git");
        if !repository_dir.join("HEAD").is_file() {
            return None;
        }
        Some(Shadow {
            repository_dir,
            work_dir,
            temp_index: base_dir.join("tmp-index"),
        })
    }

    pub(crate) fn work_dir(&self) -> &Path {
        &self.work_dir
    }

    /// Снимок текущего состояния рабочей папки: дерево git без коммита.
    pub(crate) fn snapshot_tree(&self) -> Result<String, String> {
        let _ = fs::remove_file(&self.temp_index);
        let added = self.run(&["add", "-A"], Some(&self.temp_index));
        if let Err(error) = added {
            let _ = fs::remove_file(&self.temp_index);
            return Err(error);
        }
        let tree = self.run(&["write-tree"], Some(&self.temp_index));
        let _ = fs::remove_file(&self.temp_index);
        Ok(trim_text(&tree?))
    }

    /// Коммит дерева поверх предыдущего снимка (линейная цепочка ветки).
    pub(crate) fn commit_tree(
        &self,
        tree: &str,
        parent: Option<&str>,
        message: &str,
    ) -> Result<String, String> {
        let mut args = vec!["commit-tree", tree];
        if let Some(parent) = parent {
            args.push("-p");
            args.push(parent);
        }
        args.push("-m");
        args.push(message);
        Ok(trim_text(&self.run(&args, None)?))
    }

    /// Вершина ветки снимков; None, пока не сохранено ни одного снимка.
    pub(crate) fn head(&self) -> Option<String> {
        let output = self
            .output(&["rev-parse", "--verify", "--quiet", CHECKPOINT_REF], None, None)
            .ok()?;
        if !output.status.success() {
            return None;
        }
        let sha = trim_text(&output.stdout);
        if sha.is_empty() {
            None
        } else {
            Some(sha)
        }
    }

    pub(crate) fn set_head(&self, commit: &str, previous: Option<&str>) -> Result<(), String> {
        match previous {
            Some(old) => {
                self.run(&["update-ref", CHECKPOINT_REF, commit, old], None)?;
            }
            None => {
                self.run(&["update-ref", CHECKPOINT_REF, commit], None)?;
            }
        }
        Ok(())
    }

    /// Дерево файлов коммита-снимка.
    pub(crate) fn tree_of(&self, commit: &str) -> Result<String, String> {
        let spec = format!("{commit}^{{tree}}");
        Ok(trim_text(&self.run(&["rev-parse", "--verify", &spec], None)?))
    }

    /// Число файлов в дереве снимка.
    pub(crate) fn files_in_tree(&self, tree: &str) -> Result<u32, String> {
        let output = self.run(&["ls-tree", "-r", "--name-only", "-z", tree], None)?;
        let count = output.split(|byte| *byte == 0).filter(|name| !name.is_empty()).count();
        Ok(u32::try_from(count).unwrap_or(u32::MAX))
    }

    /// Коммиты ветки снимков от новых к старым: (id, текст сообщения).
    /// limit = 0 - без ограничения (фильтр по сессии применяется до лимита).
    pub(crate) fn log_commits(&self, limit: usize) -> Result<Vec<(String, String)>, String> {
        if self.head().is_none() {
            return Ok(Vec::new());
        }
        let count_arg = format!("-n{limit}");
        let mut args = vec!["log", "--format=%H%x1f%B%x1e"];
        if limit > 0 {
            args.push(count_arg.as_str());
        }
        args.push(CHECKPOINT_REF);
        let output = self.run(&args, None)?;
        Ok(parse_log(&String::from_utf8_lossy(&output)))
    }

    /// Текст сообщения коммита-снимка.
    pub(crate) fn show_message(&self, commit: &str) -> Result<String, String> {
        let output = self.run(&["show", "-s", "--format=%B", commit], None)?;
        Ok(String::from_utf8_lossy(&output).trim().to_string())
    }

    /// Отличия двух деревьев: (код статуса, путь) от from к to.
    /// A - путь есть только в to, D - только в from, M/T - отличается.
    pub(crate) fn diff_trees(&self, from: &str, to: &str) -> Result<Vec<(char, String)>, String> {
        let output = self.run(
            &["diff-tree", "-r", "--no-renames", "--name-status", "-z", from, to],
            None,
        )?;
        Ok(parse_name_status(&output))
    }

    /// Unified diff двух деревьев: один текстовый патч на все файлы. Префиксы
    /// a/ и b/ заданы явно, чтобы пользовательские настройки git не ломали разбор.
    pub(crate) fn unified_diff(&self, from: &str, to: &str) -> Result<String, String> {
        let output = self.run(
            &[
                "diff",
                "--no-color",
                "--no-ext-diff",
                "-U3",
                "--no-renames",
                "--src-prefix=a/",
                "--dst-prefix=b/",
                from,
                to,
            ],
            None,
        )?;
        Ok(String::from_utf8_lossy(&output).to_string())
    }

    /// Записывает в рабочую папку файлы из дерева снимка (перезаписывая их).
    pub(crate) fn checkout_paths(&self, tree: &str, paths: &[String]) -> Result<(), String> {
        if paths.is_empty() {
            return Ok(());
        }
        let _ = fs::remove_file(&self.temp_index);
        let loaded = self.run(&["read-tree", tree], Some(&self.temp_index));
        if let Err(error) = loaded {
            let _ = fs::remove_file(&self.temp_index);
            return Err(error);
        }
        let mut stdin = Vec::new();
        for path in paths {
            stdin.extend_from_slice(path.as_bytes());
            stdin.push(0);
        }
        let restored = self.output(
            &["checkout-index", "-f", "-z", "--stdin"],
            Some(&self.temp_index),
            Some(&stdin),
        );
        let _ = fs::remove_file(&self.temp_index);
        let output = restored?;
        if !output.status.success() {
            return Err(friendly_git_error(&String::from_utf8_lossy(&output.stderr)));
        }
        Ok(())
    }

    fn command(&self, args: &[&str], index: Option<&Path>) -> Command {
        let mut command = Command::new("git");
        command
            .arg("--git-dir")
            .arg(&self.repository_dir)
            .arg("--work-tree")
            .arg(&self.work_dir)
            // Пользовательские настройки git (CRLF, кавычки путей, фоновая
            // сборка мусора) не должны влиять на содержимое снимков.
            .arg("-c")
            .arg("core.autocrlf=false")
            .arg("-c")
            .arg("core.safecrlf=false")
            .arg("-c")
            .arg("core.quotepath=false")
            .arg("-c")
            .arg("gc.auto=0")
            .args(args)
            .current_dir(&self.work_dir)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_AUTHOR_NAME", CHECKPOINT_AUTHOR)
            .env("GIT_AUTHOR_EMAIL", CHECKPOINT_EMAIL)
            .env("GIT_COMMITTER_NAME", CHECKPOINT_AUTHOR)
            .env("GIT_COMMITTER_EMAIL", CHECKPOINT_EMAIL)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(index) = index {
            command.env("GIT_INDEX_FILE", index);
        }
        hide_console(&mut command);
        command
    }

    fn output(
        &self,
        args: &[&str],
        index: Option<&Path>,
        stdin: Option<&[u8]>,
    ) -> Result<Output, String> {
        let mut command = self.command(args, index);
        if stdin.is_some() {
            command.stdin(Stdio::piped());
        }
        let mut child = command
            .spawn()
            .map_err(|error| format!("Не удалось запустить git: {error}"))?;
        if let Some(data) = stdin {
            if let Some(mut pipe) = child.stdin.take() {
                let _ = pipe.write_all(data);
            }
        }
        child.wait_with_output().map_err(|error| format!("Сбой git: {error}"))
    }

    fn run(&self, args: &[&str], index: Option<&Path>) -> Result<Vec<u8>, String> {
        let output = self.output(args, index, None)?;
        if !output.status.success() {
            return Err(friendly_git_error(&String::from_utf8_lossy(&output.stderr)));
        }
        Ok(output.stdout)
    }
}

/// Каталог репозитория снимков для папки: ключ - стабильный хеш пути,
/// чтобы разные регистры и слеши одного пути попадали в один снимок.
fn checkpoint_base_dir(data_dir: &Path, cwd: &str) -> PathBuf {
    data_dir.join("checkpoints").join(directory_key(cwd))
}

fn directory_key(cwd: &str) -> String {
    let mut normalized = cwd.replace('\\', "/");
    while normalized.len() > 1 && normalized.ends_with('/') {
        normalized.pop();
    }
    #[cfg(windows)]
    let normalized = normalized.to_lowercase();
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in normalized.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn validate_work_dir(cwd: &str) -> Result<PathBuf, String> {
    if cwd.trim().is_empty() {
        return Err("У сессии не указана рабочая папка".to_string());
    }
    let work_dir = PathBuf::from(cwd);
    if !work_dir.is_dir() {
        return Err("Рабочая папка сессии не найдена".to_string());
    }
    Ok(work_dir)
}

fn initialize_repository(base_dir: &Path, repository_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(base_dir)
        .map_err(|error| format!("Не удалось создать каталог снимков: {error}"))?;
    let mut init = Command::new("git");
    init.arg("init")
        .arg("--bare")
        .arg("--quiet")
        .arg(repository_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut init);
    let output = init
        .output()
        .map_err(|error| format!("Не удалось запустить git: {error}"))?;
    if !output.status.success() {
        return Err(friendly_git_error(&String::from_utf8_lossy(&output.stderr)));
    }
    // Собственный .git рабочей папки не снимаем: он не часть состояния файлов.
    let exclude = repository_dir.join("info").join("exclude");
    if let Some(parent) = exclude.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(exclude, ".git/\n").map_err(|error| format!("Не удалось настроить снимки: {error}"))
}

fn parse_log(text: &str) -> Vec<(String, String)> {
    let mut commits = Vec::new();
    for record in text.split('\u{1e}') {
        let record = record.trim_start_matches('\n');
        if record.is_empty() {
            continue;
        }
        let Some((id, message)) = record.split_once('\u{1f}') else {
            continue;
        };
        commits.push((id.trim().to_string(), message.trim().to_string()));
    }
    commits
}

fn parse_name_status(bytes: &[u8]) -> Vec<(char, String)> {
    let mut changes = Vec::new();
    let mut parts = bytes.split(|byte| *byte == 0);
    loop {
        let Some(status) = parts.next() else { break };
        if status.is_empty() {
            break;
        }
        let Some(path) = parts.next() else { break };
        if path.is_empty() {
            break;
        }
        let code = status.first().map(|byte| *byte as char).unwrap_or('M');
        changes.push((code, String::from_utf8_lossy(path).to_string()));
    }
    changes
}

fn trim_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).trim().to_string()
}

fn friendly_git_error(stderr: &str) -> String {
    let detail = stderr.lines().map(str::trim).find(|line| !line.is_empty()).unwrap_or("");
    if detail.is_empty() {
        "Не удалось сохранить снимок файлов: git завершился с ошибкой".to_string()
    } else {
        format!("Не удалось сохранить снимок файлов: {detail}")
    }
}
