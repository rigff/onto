//! Возможности Claude Code (B9): MCP-серверы, скиллы, кастомные команды и
//! подагенты проекта и пользователя. Читает конфиги (~/.claude.json,
//! .mcp.json, .claude/skills|commands|agents) и отдает их интерфейсу;
//! сломанный конфиг попадает в issues с причиной, а не теряется молча.
//! Здесь же сборка флагов запуска CLI: выключенные в сессии MCP-серверы
//! исключаются из --mcp-config, разрешенные получают правило mcp__<имя>.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::claude::session_store::{config_dir, home_dir};
use crate::local_commands::parse_frontmatter_fields;

/// Предел текста файла возможности при чтении и записи из редактора.
pub const CAPABILITY_FILE_MAX_CHARS: usize = 200_000;
/// Глубина вложенных подкаталогов команд (.claude/commands/a/b/c.md).
const COMMANDS_SCAN_DEPTH: usize = 3;
/// Предел длины описания запуска MCP-сервера в списке.
const MCP_SUMMARY_MAX_CHARS: usize = 200;
const MCP_CONFIG_DIR: &str = "mcp";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    pub name: String,
    /// user | project | local
    pub scope: String,
    /// stdio | http | sse | unknown
    pub transport: String,
    pub summary: String,
    /// Конфигурация сервера как в файле: из нее собирается --mcp-config.
    pub config: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityEntry {
    pub name: String,
    pub description: String,
    /// project | user
    pub scope: String,
    pub argument_hint: String,
    pub model: String,
    pub tools: String,
    pub path: String,
}

/// Место, где конфиг сломан: файл и причина.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityIssue {
    pub source: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub mcp_servers: Vec<McpServerInfo>,
    pub skills: Vec<CapabilityEntry>,
    pub commands: Vec<CapabilityEntry>,
    pub agents: Vec<CapabilityEntry>,
    pub issues: Vec<CapabilityIssue>,
}

/// Путь к глобальному состоянию CLI: .claude.json в каталоге конфигурации
/// (при переопределении CLAUDE_CONFIG_DIR) или в домашнем каталоге.
fn claude_json_path() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR") {
        return Some(PathBuf::from(dir).join(".claude.json"));
    }
    home_dir().map(|home| home.join(".claude.json"))
}

/// Все возможности проекта и пользователя для папки сессии.
pub fn list_capabilities(cwd: Option<&str>) -> Capabilities {
    let mut issues = Vec::new();
    let (mcp_servers, _) = collect_mcp_servers(cwd, &mut issues);
    let mut skills = Vec::new();
    let mut commands = Vec::new();
    let mut agents = Vec::new();
    if let Some(project) = cwd.map(Path::new).filter(|path| path.is_dir()) {
        let root = project.join(".claude");
        collect_entries(&root, "project", &mut skills, &mut commands, &mut agents);
    }
    collect_entries(&config_dir(), "user", &mut skills, &mut commands, &mut agents);
    Capabilities {
        mcp_servers,
        skills,
        commands,
        agents,
        issues,
    }
}

/// Объединенные MCP-серверы всех уровней: user, затем project, затем local
/// (local перекрывает project, project перекрывает user по имени сервера).
/// Возвращает список для показа и итоговую карту для запуска.
fn collect_mcp_servers(
    cwd: Option<&str>,
    issues: &mut Vec<CapabilityIssue>,
) -> (Vec<McpServerInfo>, Map<String, Value>) {
    // Порядок важен: merged.insert ниже перекрывает по имени, поэтому
    // уровни идут от слабого к сильному - user, project, local.
    let mut scoped: Vec<(&str, Map<String, Value>)> = Vec::new();
    let mut user_servers: Option<Map<String, Value>> = None;
    let mut local_servers: Option<Map<String, Value>> = None;
    if let Some(path) = claude_json_path() {
        if let Some(document) = read_json_config(&path, issues) {
            if let Some(servers) = document.get("mcpServers").and_then(Value::as_object) {
                user_servers = Some(servers.clone());
            }
            if let (Some(cwd), Some(projects)) = (cwd, document.get("projects").and_then(Value::as_object)) {
                if let Some(project) = find_project_node(projects, cwd) {
                    if let Some(servers) = project.get("mcpServers").and_then(Value::as_object) {
                        local_servers = Some(servers.clone());
                    }
                }
            }
        }
    }
    if let Some(servers) = user_servers {
        scoped.push(("user", servers));
    }
    if let Some(project_dir) = cwd.map(Path::new).filter(|path| path.is_dir()) {
        let path = project_dir.join(".mcp.json");
        if let Some(document) = read_json_config(&path, issues) {
            if let Some(servers) = document.get("mcpServers").and_then(Value::as_object) {
                scoped.push(("project", servers.clone()));
            }
        }
    }
    if let Some(servers) = local_servers {
        scoped.push(("local", servers));
    }
    let mut merged: Map<String, Value> = Map::new();
    for (_, servers) in &scoped {
        for (name, config) in servers {
            merged.insert(name.clone(), config.clone());
        }
    }
    let mut listed: Vec<McpServerInfo> = Vec::new();
    for (scope, servers) in &scoped {
        for (name, config) in servers {
            listed.push(server_info(name, scope, config));
        }
    }
    let scope_rank = |scope: &str| match scope {
        "project" => 0,
        "local" => 1,
        _ => 2,
    };
    listed.sort_by(|left, right| {
        scope_rank(&left.scope)
            .cmp(&scope_rank(&right.scope))
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    (listed, merged)
}

/// Чтение JSON-конфига: нет файла - не ошибка; битый JSON - в issues.
fn read_json_config(path: &Path, issues: &mut Vec<CapabilityIssue>) -> Option<Value> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return None,
        Err(error) => {
            issues.push(CapabilityIssue {
                source: path.to_string_lossy().to_string(),
                message: format!("Не удалось прочитать файл: {error}"),
            });
            return None;
        }
    };
    match serde_json::from_str::<Value>(&text) {
        Ok(value) => Some(value),
        Err(error) => {
            issues.push(CapabilityIssue {
                source: path.to_string_lossy().to_string(),
                message: format!("Некорректный JSON: {error}"),
            });
            None
        }
    }
}

/// Узел проекта в ~/.claude.json: ключи проектов - пути с любыми слешами и
/// регистром диска, поэтому сравниваем нормализованные.
fn find_project_node<'a>(projects: &'a Map<String, Value>, cwd: &str) -> Option<&'a Value> {
    let wanted = normalize_path(cwd);
    projects
        .iter()
        .find(|(key, _)| normalize_path(key) == wanted)
        .map(|(_, value)| value)
}

fn normalize_path(path: &str) -> String {
    let mut normalized = path.trim().replace('\\', "/").to_lowercase();
    while normalized.len() > 1 && normalized.ends_with('/') {
        normalized.pop();
    }
    normalized
}

fn server_info(name: &str, scope: &str, config: &Value) -> McpServerInfo {
    let (transport, summary) = describe_server(config);
    McpServerInfo {
        name: name.to_string(),
        scope: scope.to_string(),
        transport,
        summary,
        config: config.clone(),
    }
}

/// Вид транспорта и короткое описание запуска MCP-сервера.
fn describe_server(config: &Value) -> (String, String) {
    if let Some(command) = config.get("command").and_then(Value::as_str) {
        let mut summary = command.to_string();
        if let Some(args) = config.get("args").and_then(Value::as_array) {
            for arg in args.iter().filter_map(Value::as_str) {
                summary.push(' ');
                summary.push_str(arg);
            }
        }
        return ("stdio".to_string(), clamp_chars(&summary, MCP_SUMMARY_MAX_CHARS));
    }
    if let Some(url) = config.get("url").and_then(Value::as_str) {
        let declared = config.get("type").and_then(Value::as_str).unwrap_or("");
        let transport = if declared.eq_ignore_ascii_case("sse") { "sse" } else { "http" };
        return (transport.to_string(), clamp_chars(url, MCP_SUMMARY_MAX_CHARS));
    }
    ("unknown".to_string(), String::new())
}

fn clamp_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    text.chars().take(limit.saturating_sub(1)).collect::<String>() + "…"
}

/// Скиллы, команды и подагенты одного корня (.claude пользователя или проекта).
fn collect_entries(
    root: &Path,
    scope: &str,
    skills: &mut Vec<CapabilityEntry>,
    commands: &mut Vec<CapabilityEntry>,
    agents: &mut Vec<CapabilityEntry>,
) {
    collect_skills(&root.join("skills"), scope, skills);
    collect_commands(&root.join("commands"), "", scope, 1, commands);
    collect_agents(&root.join("agents"), scope, agents);
}

/// Скиллы: каталог навыка с SKILL.md, имя и описание из frontmatter.
fn collect_skills(dir: &Path, scope: &str, out: &mut Vec<CapabilityEntry>) {
    let mut names: Vec<String> = read_dir_names(dir);
    names.sort();
    for name in names {
        let folder = dir.join(&name);
        let skill_file = folder.join("SKILL.md");
        let Ok(content) = fs::read_to_string(&skill_file) else {
            continue;
        };
        let fields = parse_frontmatter_fields(&content);
        out.push(CapabilityEntry {
            name: field_or(&fields, "name", &name),
            description: field_or(&fields, "description", ""),
            scope: scope.to_string(),
            argument_hint: field_or(&fields, "argument-hint", ""),
            model: field_or(&fields, "model", ""),
            tools: field_or(&fields, "tools", ""),
            path: skill_file.to_string_lossy().to_string(),
        });
    }
}

/// Команды: markdown-файлы, вложенные папки дают имя через двоеточие
/// (commands/git/commit.md - это /git:commit).
fn collect_commands(
    dir: &Path,
    prefix: &str,
    scope: &str,
    depth: usize,
    out: &mut Vec<CapabilityEntry>,
) {
    let mut names = read_dir_names(dir);
    names.sort();
    for name in names {
        let path = dir.join(&name);
        if path.is_dir() {
            if depth >= COMMANDS_SCAN_DEPTH {
                continue;
            }
            let nested = if prefix.is_empty() { name } else { format!("{prefix}:{name}") };
            collect_commands(&path, &nested, scope, depth + 1, out);
            continue;
        }
        if path.extension().and_then(|ext| ext.to_str()) != Some("md") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let fields = parse_frontmatter_fields(&content);
        let command_name = if prefix.is_empty() { stem.to_string() } else { format!("{prefix}:{stem}") };
        out.push(CapabilityEntry {
            name: command_name,
            description: field_or(&fields, "description", ""),
            scope: scope.to_string(),
            argument_hint: field_or(&fields, "argument-hint", ""),
            model: field_or(&fields, "model", ""),
            tools: field_or(&fields, "tools", ""),
            path: path.to_string_lossy().to_string(),
        });
    }
}

/// Подагенты: markdown-файлы с frontmatter name/description/tools/model.
fn collect_agents(dir: &Path, scope: &str, out: &mut Vec<CapabilityEntry>) {
    let mut names = read_dir_names(dir);
    names.sort();
    for file_name in names {
        let path = dir.join(&file_name);
        if path.extension().and_then(|ext| ext.to_str()) != Some("md") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let fields = parse_frontmatter_fields(&content);
        out.push(CapabilityEntry {
            name: field_or(&fields, "name", stem),
            description: field_or(&fields, "description", ""),
            scope: scope.to_string(),
            argument_hint: String::new(),
            model: field_or(&fields, "model", ""),
            tools: field_or(&fields, "tools", ""),
            path: path.to_string_lossy().to_string(),
        });
    }
}

fn read_dir_names(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
        .filter(|name| !name.starts_with('.'))
        .collect()
}

fn field_or(fields: &BTreeMap<String, String>, key: &str, fallback: &str) -> String {
    fields
        .get(key)
        .filter(|value| !value.is_empty())
        .cloned()
        .unwrap_or_else(|| fallback.to_string())
}

/// Каталоги, чьи markdown-файлы разрешено читать и править из редактора:
/// skills, commands, agents пользователя и проекта.
fn capability_roots(cwd: Option<&str>) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    push_roots(&config_dir(), &mut roots);
    if let Some(project) = cwd.map(Path::new).filter(|path| path.is_dir()) {
        push_roots(&project.join(".claude"), &mut roots);
    }
    roots
}

fn push_roots(base: &Path, roots: &mut Vec<PathBuf>) {
    for folder in ["skills", "commands", "agents"] {
        if let Ok(resolved) = fs::canonicalize(base.join(folder)) {
            roots.push(resolved);
        }
    }
}

/// Проверяет, что путь - markdown-файл возможностей внутри разрешенных
/// каталогов (после разрешения символических ссылок и ..).
fn resolve_capability_file(cwd: Option<&str>, path: &str) -> Result<PathBuf, String> {
    let resolved = fs::canonicalize(path).map_err(|_| "Файл не найден".to_string())?;
    if resolved.extension().and_then(|ext| ext.to_str()) != Some("md") {
        return Err("Редактировать можно только markdown-файлы возможностей".to_string());
    }
    let allowed = capability_roots(cwd)
        .iter()
        .any(|root| resolved.starts_with(root));
    if !allowed {
        return Err("Файл вне каталогов возможностей (.claude/skills, commands, agents)".to_string());
    }
    Ok(resolved)
}

/// Читает файл возможности для редактора.
pub fn read_capability_file(cwd: Option<&str>, path: &str) -> Result<String, String> {
    let resolved = resolve_capability_file(cwd, path)?;
    let content = fs::read_to_string(&resolved)
        .map_err(|error| format!("Не удалось прочитать файл: {error}"))?;
    if content.chars().count() > CAPABILITY_FILE_MAX_CHARS {
        return Err("Файл слишком большой для редактора".to_string());
    }
    Ok(content)
}

/// Сохраняет правки редактора в файл возможности.
pub fn write_capability_file(cwd: Option<&str>, path: &str, content: &str) -> Result<(), String> {
    if content.chars().count() > CAPABILITY_FILE_MAX_CHARS {
        return Err(format!("Текст длиннее {CAPABILITY_FILE_MAX_CHARS} символов"));
    }
    let resolved = resolve_capability_file(cwd, path)?;
    fs::write(&resolved, content).map_err(|error| format!("Не удалось сохранить файл: {error}"))
}

/// Итог сборки флагов MCP для запуска процесса.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct McpLaunchFlags {
    /// Some - CLI работает строго по этой карте (--mcp-config + strict);
    /// None - все серверы включены, CLI загружает конфиги сам.
    pub servers: Option<Map<String, Value>>,
    /// Имена серверов, чьи инструменты разрешены без подтверждения.
    pub allowed: Vec<String>,
}

/// Политика MCP для запуска сессии: выключенные серверы убираются из
/// объединенной карты (тогда запуск идет строго по ней), разрешенные
/// получают правило mcp__<имя>. Неизвестные имена молча игнорируются.
pub fn mcp_launch_flags(cwd: &str, disabled: &[String], allowed: &[String]) -> McpLaunchFlags {
    let mut issues = Vec::new();
    let (_, merged) = collect_mcp_servers(Some(cwd), &mut issues);
    let disabled: BTreeSet<String> = disabled
        .iter()
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .collect();
    let allowed: Vec<String> = allowed
        .iter()
        .map(|name| name.trim().to_string())
        .filter(|name| {
            is_valid_server_name(name) && merged.contains_key(name) && !disabled.contains(name)
        })
        .collect();
    let servers = if !disabled.is_empty() && !merged.is_empty() {
        let mut filtered = merged;
        for name in &disabled {
            filtered.remove(name);
        }
        Some(filtered)
    } else {
        None
    };
    McpLaunchFlags { servers, allowed }
}

/// Имя MCP-сервера для правила --allowedTools: без пробелов и разделителей.
fn is_valid_server_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|symbol| symbol.is_ascii_alphanumeric() || symbol == '_' || symbol == '-')
}

/// Аргументы CLI для политики MCP сессии. Пишет --mcp-config во временный
/// файл состояния: на Windows JSON строкой через cmd не передать.
pub fn mcp_cli_args(
    state_dir: Option<&Path>,
    session_id: &str,
    cwd: &str,
    disabled: &[String],
    allowed: &[String],
) -> Vec<String> {
    if disabled.is_empty() && allowed.is_empty() {
        return Vec::new();
    }
    let flags = mcp_launch_flags(cwd, disabled, allowed);
    let mut args = Vec::new();
    if let (Some(servers), Some(state_dir)) = (&flags.servers, state_dir) {
        if let Some(path) = write_mcp_config(state_dir, session_id, servers) {
            args.push("--mcp-config".to_string());
            args.push(path);
            args.push("--strict-mcp-config".to_string());
        }
    }
    if !flags.allowed.is_empty() {
        args.push("--allowedTools".to_string());
        args.push(
            flags
                .allowed
                .iter()
                .map(|name| format!("mcp__{name}"))
                .collect::<Vec<_>>()
                .join(","),
        );
    }
    args
}

/// Пишет карту серверов в файл состояния сессии для --mcp-config.
fn write_mcp_config(state_dir: &Path, session_id: &str, servers: &Map<String, Value>) -> Option<String> {
    let safe_id: String = session_id
        .chars()
        .filter(|symbol| symbol.is_ascii_alphanumeric() || *symbol == '-')
        .collect();
    if safe_id.is_empty() {
        return None;
    }
    let dir = state_dir.join(MCP_CONFIG_DIR);
    fs::create_dir_all(&dir).ok()?;
    let path = dir.join(format!("session-{safe_id}.json"));
    let document = serde_json::json!({ "mcpServers": Value::Object(servers.clone()) });
    fs::write(&path, serde_json::to_string_pretty(&document).ok()?).ok()?;
    Some(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestEnv {
        _guard: std::sync::MutexGuard<'static, ()>,
        root: PathBuf,
        config: PathBuf,
        project: PathBuf,
        previous: Option<std::ffi::OsString>,
    }

    impl TestEnv {
        fn new(name: &str) -> TestEnv {
            let guard = crate::test_env::ENV_LOCK.lock().unwrap();
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::temp_dir().join(format!("onto-caps-{name}-{}-{unique}", std::process::id()));
            let config = root.join("claude-config");
            let project = root.join("project");
            fs::create_dir_all(&config).unwrap();
            fs::create_dir_all(project.join(".claude")).unwrap();
            let previous = std::env::var_os("CLAUDE_CONFIG_DIR");
            std::env::set_var("CLAUDE_CONFIG_DIR", &config);
            TestEnv { _guard: guard, root, config, project, previous }
        }

        fn write(&self, path: &Path, content: &str) {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }
    }

    impl Drop for TestEnv {
        fn drop(&mut self) {
            match &self.previous {
                Some(value) => std::env::set_var("CLAUDE_CONFIG_DIR", value),
                None => std::env::remove_var("CLAUDE_CONFIG_DIR"),
            }
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn lists_mcp_servers_from_all_scopes_with_precedence() {
        let env = TestEnv::new("mcp-scopes");
        let cwd = env.project.to_string_lossy().to_string();
        let windows_style = cwd.replace('/', "\\").to_uppercase();
        let claude_json = serde_json::json!({
            "mcpServers": {
                "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] },
                "shared": { "type": "http", "url": "https://user.example/mcp" }
            },
            "projects": {
                windows_style: {
                    "mcpServers": {
                        "shared": { "command": "local-server", "args": ["--stdio"] }
                    }
                }
            }
        });
        env.write(&env.config.join(".claude.json"), &claude_json.to_string());
        // Тот же сервер в project (.mcp.json) не должен перекрывать local.
        let project_json = serde_json::json!({
            "mcpServers": {
                "notion": { "type": "sse", "url": "https://mcp.notion.example/sse" },
                "shared": { "command": "project-server", "args": ["--project"] }
            }
        });
        env.write(&env.project.join(".mcp.json"), &project_json.to_string());

        let caps = list_capabilities(Some(&cwd));
        assert!(caps.issues.is_empty());
        let names: Vec<(&str, &str)> = caps
            .mcp_servers
            .iter()
            .map(|server| (server.name.as_str(), server.scope.as_str()))
            .collect();
        assert_eq!(
            names,
            vec![
                ("notion", "project"),
                ("shared", "project"),
                ("shared", "local"),
                ("github", "user"),
                ("shared", "user")
            ]
        );
        let github = caps.mcp_servers.iter().find(|server| server.name == "github").unwrap();
        assert_eq!(github.transport, "stdio");
        assert_eq!(github.summary, "npx -y @modelcontextprotocol/server-github");
        let notion = caps.mcp_servers.iter().find(|server| server.name == "notion").unwrap();
        assert_eq!(notion.transport, "sse");
        assert_eq!(notion.summary, "https://mcp.notion.example/sse");
        // local перекрывает project и user в объединенной карте.
        let (_, merged) = collect_mcp_servers(Some(&cwd), &mut Vec::new());
        assert_eq!(merged.get("shared").and_then(|v| v.get("command")).and_then(Value::as_str), Some("local-server"));
    }

    #[test]
    fn broken_mcp_config_reported_as_issue() {
        let env = TestEnv::new("mcp-broken");
        let cwd = env.project.to_string_lossy().to_string();
        env.write(&env.project.join(".mcp.json"), "{ not json");
        let caps = list_capabilities(Some(&cwd));
        assert!(caps.mcp_servers.is_empty());
        assert_eq!(caps.issues.len(), 1);
        assert!(caps.issues[0].source.ends_with(".mcp.json"));
        assert!(caps.issues[0].message.contains("Некорректный JSON"));
    }

    #[test]
    fn lists_skills_commands_and_agents_of_project_and_user() {
        let env = TestEnv::new("entries");
        let cwd = env.project.to_string_lossy().to_string();
        env.write(
            &env.project.join(".claude/skills/deploy/SKILL.md"),
            "---\nname: deploy\ndescription: >\n  Выкатывает сборку\n  на стенд\n---\nИнструкции",
        );
        env.write(
            &env.project.join(".claude/commands/review.md"),
            "---\ndescription: Ревью изменений\nargument-hint: <ветка>\n---\nТекст",
        );
        env.write(
            &env.project.join(".claude/commands/git/commit.md"),
            "---\ndescription: Коммит по шагам\n---\nТекст",
        );
        env.write(
            &env.project.join(".claude/agents/tester.md"),
            "---\nname: tester\ndescription: Прогоняет тесты\ntools: Bash, Read\nmodel: sonnet\n---\nТекст",
        );
        env.write(
            &env.config.join("skills/notes/SKILL.md"),
            "---\ndescription: Заметки пользователя\n---\nТекст",
        );
        env.write(
            &env.config.join("commands/cleanup.md"),
            "---\ndescription: Уборка\n---\nТекст",
        );
        env.write(
            &env.config.join("agents/reviewer.md"),
            "---\ndescription: Проверяет код\nmodel: opus\n---\nТекст",
        );

        let caps = list_capabilities(Some(&cwd));
        let skills: Vec<(String, String, String)> = caps
            .skills
            .iter()
            .map(|entry| (entry.name.clone(), entry.scope.clone(), entry.description.clone()))
            .collect();
        assert_eq!(
            skills,
            vec![
                ("deploy".to_string(), "project".to_string(), "Выкатывает сборку на стенд".to_string()),
                ("notes".to_string(), "user".to_string(), "Заметки пользователя".to_string()),
            ]
        );
        let commands: Vec<(String, String, String)> = caps
            .commands
            .iter()
            .map(|entry| (entry.name.clone(), entry.scope.clone(), entry.argument_hint.clone()))
            .collect();
        assert_eq!(
            commands,
            vec![
                ("git:commit".to_string(), "project".to_string(), String::new()),
                ("review".to_string(), "project".to_string(), "<ветка>".to_string()),
                ("cleanup".to_string(), "user".to_string(), String::new()),
            ]
        );
        let agents = &caps.agents;
        assert_eq!(agents.len(), 2);
        assert_eq!(agents[0].name, "tester");
        assert_eq!(agents[0].tools, "Bash, Read");
        assert_eq!(agents[0].model, "sonnet");
        assert_eq!(agents[0].scope, "project");
        assert_eq!(agents[1].name, "reviewer");
        assert_eq!(agents[1].model, "opus");
        assert_eq!(agents[1].scope, "user");
        assert!(agents[0].path.ends_with("tester.md"));
    }

    #[test]
    fn capability_file_editor_stays_inside_allowed_dirs() {
        let env = TestEnv::new("editor");
        let cwd = env.project.to_string_lossy().to_string();
        let command = env.project.join(".claude/commands/review.md");
        env.write(&command, "---\ndescription: Ревью\n---\nСтарый текст");
        let outside = env.root.join("secret.md");
        env.write(&outside, "Секрет");
        let path = command.to_string_lossy().to_string();
        assert!(read_capability_file(Some(&cwd), &path).unwrap().contains("Старый текст"));
        write_capability_file(Some(&cwd), &path, "---\ndescription: Ревью\n---\nНовый текст").unwrap();
        assert!(fs::read_to_string(&command).unwrap().contains("Новый текст"));
        // Вне каталогов возможностей и не markdown - отказ.
        assert!(read_capability_file(Some(&cwd), &outside.to_string_lossy()).is_err());
        assert!(write_capability_file(Some(&cwd), &outside.to_string_lossy(), "x").is_err());
        let traversal = format!("{}\\..\\..\\secret.md", env.project.join(".claude/commands").to_string_lossy());
        assert!(read_capability_file(Some(&cwd), &traversal).is_err());
    }

    #[test]
    fn mcp_launch_flags_filter_disabled_and_allow_known() {
        let env = TestEnv::new("flags");
        let cwd = env.project.to_string_lossy().to_string();
        env.write(
            &env.project.join(".mcp.json"),
            &serde_json::json!({ "mcpServers": {
                "github": { "command": "gh-mcp" },
                "files": { "command": "files-mcp" }
            }}).to_string(),
        );
        // Ничего не меняли: флагов нет.
        let empty = mcp_launch_flags(&cwd, &[], &[]);
        assert!(empty.servers.is_none() && empty.allowed.is_empty());
        // Выключили github, разрешили files и выключенный github.
        let flags = mcp_launch_flags(&cwd, &["github".into()], &["files".into(), "github".into(), "ghost".into()]);
        let servers = flags.servers.expect("должен быть отфильтрованный конфиг");
        assert!(!servers.contains_key("github"));
        assert!(servers.contains_key("files"));
        assert_eq!(flags.allowed, vec!["files".to_string()]);
    }

    #[test]
    fn mcp_cli_args_write_config_file_and_allowed_tools() {
        let env = TestEnv::new("cli-args");
        let cwd = env.project.to_string_lossy().to_string();
        env.write(
            &env.project.join(".mcp.json"),
            &serde_json::json!({ "mcpServers": {
                "github": { "command": "gh-mcp" },
                "files": { "command": "files-mcp" }
            }}).to_string(),
        );
        let state_dir = env.root.join("app-data");
        assert!(mcp_cli_args(Some(&state_dir), "s-1", &cwd, &[], &[]).is_empty());
        let args = mcp_cli_args(Some(&state_dir), "s-1", &cwd, &["github".into()], &["files".into()]);
        assert_eq!(args[0], "--mcp-config");
        let config_path = &args[1];
        assert!(config_path.ends_with("session-s-1.json"));
        assert_eq!(args[2], "--strict-mcp-config");
        assert_eq!(args[3], "--allowedTools");
        assert_eq!(args[4], "mcp__files");
        let written = fs::read_to_string(config_path).unwrap();
        assert!(written.contains("files-mcp"));
        assert!(!written.contains("gh-mcp"));
        // Без каталога состояния файл не пишется и флаг конфига пропадает,
        // но allowedTools остается.
        let without_dir = mcp_cli_args(None, "s-1", &cwd, &["github".into()], &["files".into()]);
        assert_eq!(without_dir, vec!["--allowedTools".to_string(), "mcp__files".to_string()]);
    }
}
