//! Локальные скиллы и пользовательские команды из ~/.claude и .claude проекта.
//! Нужны для подсказок при вводе до того, как процесс Claude что-либо пришлет.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde::Serialize;

use crate::claude::session_store::config_dir;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCommand {
    pub name: String,
    pub description: String,
    pub argument_hint: String,
}

/// Команды из скиллов и markdown-команд: сначала глобальные, потом проекта.
pub fn list_local_commands(cwd: Option<&str>) -> Vec<LocalCommand> {
    let mut roots = vec![config_dir()];
    if let Some(cwd) = cwd {
        roots.push(Path::new(cwd).join(".claude"));
    }
    let mut commands: Vec<LocalCommand> = Vec::new();
    for root in roots {
        commands.extend(scan_skills(&root.join("skills")));
        commands.extend(scan_commands(&root.join("commands")));
    }
    let mut seen = HashSet::new();
    commands.retain(|command| seen.insert(command.name.clone()));
    commands
}

/// Скиллы: каталог навыка с файлом SKILL.md, имя и описание из frontmatter.
fn scan_skills(dir: &Path) -> Vec<LocalCommand> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut result = Vec::new();
    for entry in entries.flatten() {
        let Ok(content) = fs::read_to_string(entry.path().join("SKILL.md")) else {
            continue;
        };
        let (name, description, argument_hint) = parse_frontmatter(&content);
        let name = name.unwrap_or_else(|| entry.file_name().to_string_lossy().to_string());
        result.push(LocalCommand { name, description, argument_hint });
    }
    result
}

/// Пользовательские команды: markdown-файлы, имя команды - имя файла.
fn scan_commands(dir: &Path) -> Vec<LocalCommand> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut result = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("md") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|name| name.to_str()) else {
            continue;
        };
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let (_, description, argument_hint) = parse_frontmatter(&content);
        result.push(LocalCommand { name: stem.to_string(), description, argument_hint });
    }
    result
}

/// Достает name, description и argument-hint из YAML-шапки markdown-файла.
fn parse_frontmatter(markdown: &str) -> (Option<String>, String, String) {
    let mut lines = markdown.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, String::new(), String::new());
    }
    let mut name: Option<String> = None;
    let mut description = String::new();
    let mut argument_hint = String::new();
    let mut block: Option<&str> = None;
    for line in lines {
        let trimmed = line.trim();
        if trimmed == "---" {
            break;
        }
        // Строки с отступом - продолжение многострочного значения (блок >).
        if line.starts_with(' ') || line.starts_with('\t') {
            if block == Some("description") && !trimmed.is_empty() {
                if !description.is_empty() {
                    description.push(' ');
                }
                description.push_str(trimmed);
            }
            continue;
        }
        block = None;
        if let Some(value) = trimmed.strip_prefix("name:") {
            name = Some(unquote(value));
        } else if let Some(value) = trimmed.strip_prefix("description:") {
            block = Some("description");
            description = block_value(value);
        } else if let Some(value) = trimmed.strip_prefix("argument-hint:") {
            block = Some("argument-hint");
            argument_hint = block_value(value);
        }
    }
    (name, description, argument_hint)
}

/// Значение ключа: пустая строка для блочного ">" или "|", иначе текст без кавычек.
fn block_value(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed == ">" || trimmed == "|" || trimmed == ">-" || trimmed == "|-" {
        return String::new();
    }
    unquote(trimmed)
}

fn unquote(value: &str) -> String {
    value.trim().trim_matches(|c| c == '"' || c == '\'').to_string()
}
