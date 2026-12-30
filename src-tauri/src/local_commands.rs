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
    let fields = parse_frontmatter_fields(markdown);
    (
        fields.get("name").filter(|value| !value.is_empty()).cloned(),
        fields.get("description").cloned().unwrap_or_default(),
        fields.get("argument-hint").cloned().unwrap_or_default(),
    )
}

/// Поля YAML-шапки markdown-файла (между двумя "---"): ключи в нижнем
/// регистре, значения без кавычек. Строки с отступом - продолжение значения
/// предыдущего ключа (блок >, | или перенос длинной строки): склеиваются
/// пробелом. Общий для команд, скиллов и подагентов.
pub(crate) fn parse_frontmatter_fields(markdown: &str) -> std::collections::BTreeMap<String, String> {
    let mut fields = std::collections::BTreeMap::new();
    let mut lines = markdown.lines();
    if lines.next().map(str::trim) != Some("---") {
        return fields;
    }
    let mut current: Option<String> = None;
    for line in lines {
        let trimmed = line.trim();
        if trimmed == "---" {
            break;
        }
        if line.starts_with(' ') || line.starts_with('\t') {
            if let Some(key) = &current {
                if !trimmed.is_empty() {
                    let value = fields.entry(key.clone()).or_insert_with(String::new);
                    if !value.is_empty() {
                        value.push(' ');
                    }
                    value.push_str(trimmed);
                }
            }
            continue;
        }
        let Some((key, value)) = trimmed.split_once(':') else {
            current = None;
            continue;
        };
        let key = key.trim().to_ascii_lowercase();
        fields.insert(key.clone(), block_value(value));
        current = Some(key);
    }
    fields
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
