//! Поиск файлов проекта для @-подсказок в поле сообщения.

use std::path::Path;

const SKIP_DIRS: [&str; 11] = [
    "node_modules",
    ".git",
    "target",
    "dist",
    "build",
    ".next",
    ".cache",
    ".venv",
    "venv",
    "__pycache__",
    ".idea",
];
const MAX_DEPTH: usize = 5;
const MAX_VISITED: usize = 5000;
const MAX_RESULTS: usize = 20;

/// Пути относительно cwd, содержащие query; каталоги с завершающим слэшем.
pub fn search_paths(cwd: &str, query: &str) -> Result<Vec<String>, String> {
    let root = Path::new(cwd);
    if !root.is_dir() {
        return Err("Рабочий каталог не найден".to_string());
    }
    let needle = query.to_lowercase();
    let mut matches = Vec::new();
    let mut visited = 0usize;
    walk(root, "", 0, &needle, &mut visited, &mut matches);
    Ok(matches)
}

fn walk(
    dir: &Path,
    prefix: &str,
    depth: usize,
    needle: &str,
    visited: &mut usize,
    matches: &mut Vec<String>,
) {
    if depth > MAX_DEPTH || *visited >= MAX_VISITED || matches.len() >= MAX_RESULTS {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<_> = entries.flatten().collect();
    items.sort_by_key(|entry| entry.file_name());
    for entry in items {
        if *visited >= MAX_VISITED || matches.len() >= MAX_RESULTS {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
        if is_dir && SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        *visited += 1;
        let relative = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
        let display = if is_dir { format!("{relative}/") } else { relative.clone() };
        if needle.is_empty() || display.to_lowercase().contains(needle) {
            matches.push(display);
        }
        if is_dir {
            walk(&entry.path(), &relative, depth + 1, needle, visited, matches);
        }
    }
}
