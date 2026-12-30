//! Точки отката (checkpoints): снимок рабочей папки сессии на границе хода
//! и возврат файлов к этому снимку. Снимки живут в теневом git-репозитории в
//! данных приложения (shadow.rs), git пользователя и история сессий не
//! затрагиваются.

pub mod shadow;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use shadow::Shadow;

/// Операции со снимками идут по очереди: временный индекс и ветка снимков
/// в теневом репозитории не рассчитаны на параллельные запуски.
static CHECKPOINT_LOCK: Mutex<()> = Mutex::new(());

/// Сколько последних снимков возвращает список.
const LIST_LIMIT: usize = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckpointKind {
    /// Снимок до хода: к нему возвращает "Откатить ход".
    Pre,
    /// Снимок после хода: по нему видно, что менялось после его конца.
    Post,
    /// Автоснимок перед откатом: сам откат можно вернуть обратно.
    Auto,
}

impl CheckpointKind {
    fn as_str(self) -> &'static str {
        match self {
            CheckpointKind::Pre => "pre",
            CheckpointKind::Post => "post",
            CheckpointKind::Auto => "auto",
        }
    }

    fn parse(value: &str) -> Option<CheckpointKind> {
        match value {
            "pre" => Some(CheckpointKind::Pre),
            "post" => Some(CheckpointKind::Post),
            "auto" => Some(CheckpointKind::Auto),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointInfo {
    pub id: String,
    pub created_at_ms: u64,
    pub file_count: u32,
    /// Сколько файлов ход изменил относительно снимка "до": есть только у
    /// снимков "после" нового образца; null - неизвестно (старые снимки).
    pub changed_files: Option<u32>,
    pub kind: CheckpointKind,
    pub session_id: String,
    pub turn_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RestoreAction {
    /// Файл вернется к содержимому из снимка (изменен, удален или появится).
    Restore,
    /// Файла не было в снимке: он будет удален.
    Remove,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreStep {
    pub path: String,
    pub action: RestoreAction,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePlan {
    pub checkpoint: CheckpointInfo,
    pub files: Vec<RestoreStep>,
    /// Файлы, измененные после конца хода (или после выбранного снимка):
    /// откат затронет и эти правки, нужен явный выбор пользователя.
    pub conflicts: Vec<RestoreStep>,
    /// Снимок после хода найден: без него поздние правки не отследить.
    pub has_post_snapshot: bool,
    /// Можно ли откатить только файлы этого хода (нужна пара "до"/"после").
    pub can_restore_turn: bool,
}

/// Что откатывать: весь каталог к состоянию снимка или только файлы хода.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RestoreScope {
    /// Весь каталог к состоянию снимка.
    #[default]
    All,
    /// Только файлы, которые изменил ход этого снимка (разница "до" и "после").
    Turn,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreOutcome {
    pub done: bool,
    pub restored: u32,
    pub removed: u32,
    /// При отказе без force: файлы, измененные после хода.
    pub conflicts: Vec<RestoreStep>,
}

/// Один файл сводного diff между снимками (или снимком и текущим состоянием).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    /// added | modified | deleted.
    pub kind: String,
    pub added: u32,
    pub removed: u32,
    /// Unified diff файла (хвост обрезается на очень больших правках).
    pub diff: String,
}

/// Сводка изменений: файлы со своим diff и общие счетчики строк.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangesSummary {
    pub files: Vec<ChangedFile>,
    pub added: u32,
    pub removed: u32,
}

/// Итог отката одного файла к снимку.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRestoreOutcome {
    /// Файл изменился (false - уже совпадал со снимком).
    pub changed: bool,
    /// Файла не было в снимке и он удален.
    pub removed: bool,
}

/// Предел одного diff файла в сводке: гигантские файлы не должны раздувать
/// состояние окна и ответ веб-клиенту.
const MAX_FILE_DIFF_CHARS: usize = 60_000;

/// Снимок текущей папки перед ходом или после него.
pub fn create_checkpoint(
    data_dir: &Path,
    cwd: &str,
    kind: CheckpointKind,
    session_id: &str,
    turn_id: &str,
) -> Result<CheckpointInfo, String> {
    let _guard = lock_checkpoints()?;
    let shadow = Shadow::open(data_dir, cwd)?;
    let tree = shadow.snapshot_tree()?;
    let changed_files = match kind {
        CheckpointKind::Post => turn_change_count(&shadow, &tree, session_id, turn_id),
        _ => None,
    };
    save_tree_snapshot(&shadow, &tree, kind, session_id, turn_id, changed_files)
}

/// Снимки папки от новых к старым; можно ограничить одной сессией.
pub fn list_checkpoints(
    data_dir: &Path,
    cwd: &str,
    session_id: Option<&str>,
) -> Result<Vec<CheckpointInfo>, String> {
    let _guard = lock_checkpoints()?;
    let Some(shadow) = Shadow::existing(data_dir, cwd) else {
        return Ok(Vec::new());
    };
    let commits = shadow.log_commits(0)?;
    let mut items = Vec::new();
    for (id, message) in commits {
        let Some(info) = parse_message(&id, &message) else { continue };
        if let Some(session) = session_id {
            if info.session_id != session {
                continue;
            }
        }
        items.push(info);
        if items.len() >= LIST_LIMIT {
            break;
        }
    }
    Ok(items)
}

/// Что изменится в папке при откате к снимку: список файлов и конфликты.
/// scope - весь каталог к снимку или только файлы этого хода.
pub fn restore_plan(
    data_dir: &Path,
    cwd: &str,
    id: &str,
    scope: RestoreScope,
) -> Result<RestorePlan, String> {
    let _guard = lock_checkpoints()?;
    let shadow = shadow_for_restore(data_dir, cwd)?;
    Ok(build_plan(&shadow, id, scope)?.plan)
}

/// Сводный diff от снимка from к снимку to; без to - к текущему состоянию папки.
pub fn diff_checkpoints(
    data_dir: &Path,
    cwd: &str,
    from_id: &str,
    to_id: Option<&str>,
) -> Result<ChangesSummary, String> {
    let _guard = lock_checkpoints()?;
    let shadow = shadow_for_restore(data_dir, cwd)?;
    let from_tree = snapshot_tree_by_id(&shadow, from_id)?;
    let to_tree = match to_id {
        Some(to_id) => snapshot_tree_by_id(&shadow, to_id)?,
        None => shadow.snapshot_tree()?,
    };
    if from_tree == to_tree {
        return Ok(ChangesSummary {
            files: Vec::new(),
            added: 0,
            removed: 0,
        });
    }
    let patch = shadow.unified_diff(&from_tree, &to_tree)?;
    Ok(parse_patch(&patch))
}

/// Откатывает один файл к снимку (остальные файлы папки не трогаются).
pub fn restore_checkpoint_file(
    data_dir: &Path,
    cwd: &str,
    id: &str,
    path: &str,
) -> Result<FileRestoreOutcome, String> {
    let _guard = lock_checkpoints()?;
    if !is_safe_relative_path(path) {
        return Err("Недопустимый путь файла".to_string());
    }
    let shadow = shadow_for_restore(data_dir, cwd)?;
    let target_tree = snapshot_tree_by_id(&shadow, id)?;
    let current_tree = shadow.snapshot_tree()?;
    let change = shadow
        .diff_trees(&current_tree, &target_tree)?
        .into_iter()
        .find(|(_, changed_path)| changed_path == path);
    let Some((code, _)) = change else {
        return Ok(FileRestoreOutcome {
            changed: false,
            removed: false,
        });
    };
    let step = step_for_status(code, path).ok_or_else(|| "Неподдерживаемый вид изменения".to_string())?;
    // Откат файла обратим: перед перезаписью сохраняем текущее состояние
    // папки автоснимком, как и полный откат.
    let message = shadow
        .show_message(id)
        .map_err(|_| "Точка отката не найдена: возможно, снимок уже удален".to_string())?;
    let checkpoint =
        parse_message(id, &message).ok_or_else(|| "Повреждены данные точки отката".to_string())?;
    save_tree_snapshot(
        &shadow,
        &current_tree,
        CheckpointKind::Auto,
        &checkpoint.session_id,
        &checkpoint.turn_id,
        None,
    )?;
    match step.action {
        RestoreAction::Restore => shadow.checkout_paths(&target_tree, &[path.to_string()])?,
        RestoreAction::Remove => remove_worktree_file(shadow.work_dir(), path),
    }
    Ok(FileRestoreOutcome {
        changed: true,
        removed: step.action == RestoreAction::Remove,
    })
}

/// Возвращает файлы папки к снимку. Без force отказывает, если после хода
/// файлы менялись (conflicts) или снимка "после" нет и поздние правки не
/// отследить, и ничего не трогает.
pub fn restore_checkpoint(
    data_dir: &Path,
    cwd: &str,
    id: &str,
    force: bool,
    scope: RestoreScope,
) -> Result<RestoreOutcome, String> {
    let _guard = lock_checkpoints()?;
    let shadow = shadow_for_restore(data_dir, cwd)?;
    let built = build_plan(&shadow, id, scope)?;
    let plan = built.plan;
    if (!plan.conflicts.is_empty() || !plan.has_post_snapshot) && !force {
        return Ok(RestoreOutcome {
            done: false,
            restored: 0,
            removed: 0,
            conflicts: plan.conflicts,
        });
    }
    if plan.files.is_empty() {
        return Ok(RestoreOutcome {
            done: true,
            restored: 0,
            removed: 0,
            conflicts: Vec::new(),
        });
    }
    // Текущее состояние сохраняется автоснимком: сам откат становится точкой
    // отката, и его можно вернуть из списка.
    save_tree_snapshot(
        &shadow,
        &built.current_tree,
        CheckpointKind::Auto,
        &plan.checkpoint.session_id,
        &plan.checkpoint.turn_id,
        None,
    )?;
    let mut restore_paths = Vec::new();
    let mut remove_paths = Vec::new();
    for step in &plan.files {
        match step.action {
            RestoreAction::Restore => restore_paths.push(step.path.clone()),
            RestoreAction::Remove => remove_paths.push(step.path.clone()),
        }
    }
    shadow.checkout_paths(&built.target_tree, &restore_paths)?;
    for path in &remove_paths {
        remove_worktree_file(shadow.work_dir(), path);
    }
    Ok(RestoreOutcome {
        done: true,
        restored: u32::try_from(restore_paths.len()).unwrap_or(u32::MAX),
        removed: u32::try_from(remove_paths.len()).unwrap_or(u32::MAX),
        conflicts: Vec::new(),
    })
}

struct BuiltPlan {
    plan: RestorePlan,
    target_tree: String,
    current_tree: String,
}

fn build_plan(shadow: &Shadow, id: &str, scope: RestoreScope) -> Result<BuiltPlan, String> {
    if !is_commit_id(id) {
        return Err("Точка отката не найдена".to_string());
    }
    let message = shadow
        .show_message(id)
        .map_err(|_| "Точка отката не найдена: возможно, снимок уже удален".to_string())?;
    let checkpoint =
        parse_message(id, &message).ok_or_else(|| "Повреждены данные точки отката".to_string())?;
    let reference = reference_commit(shadow, &checkpoint, id)?;
    // Откатить только ход можно лишь по паре "до/после": проверяем до
    // дорогого снимка всей папки.
    if scope == RestoreScope::Turn {
        if checkpoint.kind != CheckpointKind::Pre {
            return Err("Откатить только ход можно лишь из снимка до хода".to_string());
        }
        if reference.is_none() {
            return Err(
                "Снимок после хода не сохранился: можно вернуть только весь каталог".to_string(),
            );
        }
    }
    let target_tree = shadow.tree_of(id)?;
    let current_tree = shadow.snapshot_tree()?;
    let changes = shadow.diff_trees(&current_tree, &target_tree)?;
    let all_files: Vec<RestoreStep> = changes
        .iter()
        .filter_map(|(code, path)| step_for_status(*code, path))
        .collect();
    let has_post_snapshot = reference.is_some();
    let can_restore_turn = checkpoint.kind == CheckpointKind::Pre && has_post_snapshot;
    let (files, conflicts) = match scope {
        RestoreScope::All => {
            let conflicts =
                conflicts_against(shadow, &current_tree, &all_files, reference.as_deref())?;
            (all_files, conflicts)
        }
        RestoreScope::Turn => {
            let post = reference.clone().unwrap_or_default();
            // Файлы, которые изменил сам ход: разница снимка "до" и "после".
            // Правки следующих ходов в других файлах остаются на месте.
            let post_tree = shadow.tree_of(&post)?;
            let turn_changes = shadow.diff_trees(&target_tree, &post_tree)?;
            let turn_paths: HashSet<&str> =
                turn_changes.iter().map(|(_, path)| path.as_str()).collect();
            let turn_files: Vec<RestoreStep> = all_files
                .into_iter()
                .filter(|step| turn_paths.contains(step.path.as_str()))
                .collect();
            let conflicts =
                conflicts_against(shadow, &current_tree, &turn_files, Some(post.as_str()))?;
            (turn_files, conflicts)
        }
    };
    let plan = RestorePlan {
        checkpoint,
        files,
        conflicts,
        has_post_snapshot,
        can_restore_turn,
    };
    Ok(BuiltPlan {
        plan,
        target_tree,
        current_tree,
    })
}

/// Поздние правки: файлы плана, изменившиеся после опорного снимка.
/// Опорный снимок - конец выбранного хода (или сам снимок для post/auto).
fn conflicts_against(
    shadow: &Shadow,
    current_tree: &str,
    files: &[RestoreStep],
    reference: Option<&str>,
) -> Result<Vec<RestoreStep>, String> {
    let Some(reference) = reference else {
        return Ok(Vec::new());
    };
    let reference_tree = shadow.tree_of(reference)?;
    let later = shadow.diff_trees(current_tree, &reference_tree)?;
    let by_path: HashMap<&str, &RestoreStep> =
        files.iter().map(|step| (step.path.as_str(), step)).collect();
    Ok(later
        .iter()
        .filter_map(|(_, path)| by_path.get(path.as_str()).map(|step| (*step).clone()))
        .collect())
}

/// Снимок, с которым сравниваются поздние правки: конец выбранного хода.
/// Для снимка после хода и автоснимка это он сам, для снимка до хода -
/// парный снимок после хода, если он сохранен.
fn reference_commit(
    shadow: &Shadow,
    checkpoint: &CheckpointInfo,
    id: &str,
) -> Result<Option<String>, String> {
    match checkpoint.kind {
        CheckpointKind::Post | CheckpointKind::Auto => Ok(Some(id.to_string())),
        CheckpointKind::Pre => {
            let commits = shadow.log_commits(0)?;
            for (commit_id, message) in commits {
                if commit_id == id {
                    continue;
                }
                let Some(info) = parse_message(&commit_id, &message) else { continue };
                if info.kind == CheckpointKind::Post
                    && info.session_id == checkpoint.session_id
                    && info.turn_id == checkpoint.turn_id
                {
                    return Ok(Some(commit_id));
                }
            }
            Ok(None)
        }
    }
}

fn save_tree_snapshot(
    shadow: &Shadow,
    tree: &str,
    kind: CheckpointKind,
    session_id: &str,
    turn_id: &str,
    changed_files: Option<u32>,
) -> Result<CheckpointInfo, String> {
    let file_count = shadow.files_in_tree(tree)?;
    let created_at_ms = now_ms();
    let message = build_message(kind, session_id, turn_id, created_at_ms, file_count, changed_files);
    let parent = shadow.head();
    let id = shadow.commit_tree(tree, parent.as_deref(), &message)?;
    shadow.set_head(&id, parent.as_deref())?;
    Ok(CheckpointInfo {
        id,
        created_at_ms,
        file_count,
        changed_files,
        kind,
        session_id: single_line(session_id),
        turn_id: single_line(turn_id),
    })
}

/// Сколько файлов ход изменил между снимком "до" и деревом после хода.
/// None, если парного снимка "до" нет или diff не посчитался: тогда при
/// показе ревью считаем, что изменения могли быть.
fn turn_change_count(
    shadow: &Shadow,
    tree: &str,
    session_id: &str,
    turn_id: &str,
) -> Option<u32> {
    let session = single_line(session_id);
    let turn = single_line(turn_id);
    let commits = shadow.log_commits(0).ok()?;
    for (commit_id, message) in commits {
        let Some(info) = parse_message(&commit_id, &message) else { continue };
        if info.kind != CheckpointKind::Pre || info.session_id != session || info.turn_id != turn {
            continue;
        }
        let pre_tree = shadow.tree_of(&commit_id).ok()?;
        let changed = shadow.diff_trees(&pre_tree, tree).ok()?;
        return Some(u32::try_from(changed.len()).unwrap_or(u32::MAX));
    }
    None
}

fn shadow_for_restore(data_dir: &Path, cwd: &str) -> Result<Shadow, String> {
    Shadow::existing(data_dir, cwd)
        .ok_or_else(|| "Точки отката для этой папки еще не создавались".to_string())
}

fn snapshot_tree_by_id(shadow: &Shadow, id: &str) -> Result<String, String> {
    if !is_commit_id(id) {
        return Err("Точка отката не найдена".to_string());
    }
    shadow
        .tree_of(id)
        .map_err(|_| "Точка отката не найдена: возможно, снимок уже удален".to_string())
}

/// Путь файла от корня папки: без абсолютных путей и выхода через "..".
fn is_safe_relative_path(path: &str) -> bool {
    if path.trim().is_empty() {
        return false;
    }
    let candidate = Path::new(path);
    if candidate.is_absolute() {
        return false;
    }
    candidate.components().all(|component| {
        matches!(
            component,
            std::path::Component::Normal(_) | std::path::Component::CurDir
        )
    })
}

/// Разбирает общий unified diff git на файлы: путь, вид, счетчики и текст.
fn parse_patch(patch: &str) -> ChangesSummary {
    let mut files: Vec<ChangedFile> = Vec::new();
    let mut block: Vec<&str> = Vec::new();
    for line in patch.lines() {
        if line.starts_with("diff --git ") {
            if let Some(file) = parse_patch_block(&block) {
                files.push(file);
            }
            block.clear();
        }
        block.push(line);
    }
    if let Some(file) = parse_patch_block(&block) {
        files.push(file);
    }
    let added = files.iter().map(|file| file.added).sum();
    let removed = files.iter().map(|file| file.removed).sum();
    ChangesSummary {
        files,
        added,
        removed,
    }
}

fn parse_patch_block(lines: &[&str]) -> Option<ChangedFile> {
    if lines.is_empty() {
        return None;
    }
    let mut path: Option<String> = None;
    let mut old_path: Option<String> = None;
    let mut kind = "modified";
    let mut added = 0u32;
    let mut removed = 0u32;
    let mut in_hunk = false;
    for line in lines {
        if line.starts_with("@@") {
            in_hunk = true;
            continue;
        }
        if in_hunk {
            if line.starts_with('+') {
                added += 1;
            } else if line.starts_with('-') {
                removed += 1;
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("+++ ") {
            if rest == "/dev/null" {
                kind = "deleted";
            } else if let Some(name) = rest.strip_prefix("b/") {
                path = Some(name.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("--- ") {
            if rest != "/dev/null" {
                old_path = rest.strip_prefix("a/").map(str::to_string);
            }
        } else if line.starts_with("new file mode ") {
            kind = "added";
        } else if line.starts_with("deleted file mode ") {
            kind = "deleted";
        }
    }
    if path.is_none() && old_path.is_none() {
        // Бинарные файлы приходят без строк +++/---: путь берем из шапки.
        let header = lines.first().and_then(|line| line.strip_prefix("diff --git "))?;
        path = header.rfind(" b/").map(|index| header[index + 3..].to_string());
    }
    let resolved = path.or(old_path)?;
    let joined = lines.join("\n");
    let diff = if joined.chars().count() > MAX_FILE_DIFF_CHARS {
        format!("{}\n... diff обрезан", joined.chars().take(MAX_FILE_DIFF_CHARS).collect::<String>())
    } else {
        joined
    };
    Some(ChangedFile {
        path: resolved,
        kind: kind.to_string(),
        added,
        removed,
        diff,
    })
}

fn step_for_status(code: char, path: &str) -> Option<RestoreStep> {
    let action = match code {
        'A' | 'M' | 'T' => RestoreAction::Restore,
        'D' => RestoreAction::Remove,
        _ => return None,
    };
    Some(RestoreStep {
        path: path.to_string(),
        action,
    })
}

fn remove_worktree_file(work_dir: &Path, relative_path: &str) {
    let full = work_dir.join(relative_path);
    let _ = fs::remove_file(&full);
    // Подчищаем опустевшие каталоги вверх до корня папки, не выходя за него.
    let mut parent = full.parent().map(Path::to_path_buf);
    while let Some(directory) = parent {
        if directory == work_dir || !directory.starts_with(work_dir) {
            break;
        }
        if fs::remove_dir(&directory).is_err() {
            break;
        }
        parent = directory.parent().map(Path::to_path_buf);
    }
}

fn build_message(
    kind: CheckpointKind,
    session_id: &str,
    turn_id: &str,
    created_at_ms: u64,
    file_count: u32,
    changed_files: Option<u32>,
) -> String {
    let mut message = format!(
        "onto checkpoint\n\nkind: {}\nsession: {}\nturn: {}\nts: {}\nfiles: {}\n",
        kind.as_str(),
        single_line(session_id),
        single_line(turn_id),
        created_at_ms,
        file_count
    );
    if let Some(changed) = changed_files {
        message.push_str(&format!("changed: {changed}\n"));
    }
    message
}

fn parse_message(id: &str, message: &str) -> Option<CheckpointInfo> {
    let mut kind = None;
    let mut session_id = None;
    let mut turn_id = None;
    let mut created_at_ms = None;
    let mut file_count = None;
    let mut changed_files = None;
    for line in message.lines() {
        let Some((key, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match key.trim() {
            "kind" => kind = CheckpointKind::parse(value),
            "session" => session_id = Some(value.to_string()),
            "turn" => turn_id = Some(value.to_string()),
            "ts" => created_at_ms = value.parse().ok(),
            "files" => file_count = value.parse().ok(),
            "changed" => changed_files = value.parse().ok(),
            _ => {}
        }
    }
    Some(CheckpointInfo {
        id: id.to_string(),
        created_at_ms: created_at_ms?,
        file_count: file_count?,
        changed_files,
        kind: kind?,
        session_id: session_id?,
        turn_id: turn_id?,
    })
}

fn single_line(value: &str) -> String {
    value.replace(['\r', '\n'], " ").trim().to_string()
}

fn is_commit_id(id: &str) -> bool {
    (40..=64).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn lock_checkpoints() -> Result<MutexGuard<'static, ()>, String> {
    // Паника в потоке не должна навсегда закрывать снимки до перезапуска.
    Ok(CHECKPOINT_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct TestDirs {
        root: PathBuf,
        data_dir: PathBuf,
        work_dir: PathBuf,
    }

    impl TestDirs {
        fn new(name: &str) -> TestDirs {
            let root = std::env::temp_dir().join(format!(
                "onto-checkpoint-{name}-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&root);
            let data_dir = root.join("app-data");
            let work_dir = root.join("work");
            fs::create_dir_all(&data_dir).unwrap();
            fs::create_dir_all(work_dir.join("src")).unwrap();
            TestDirs {
                root,
                data_dir,
                work_dir,
            }
        }

        fn cwd(&self) -> String {
            self.work_dir.to_string_lossy().to_string()
        }

        fn write(&self, relative: &str, contents: &str) {
            let path = self.work_dir.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(path, contents).unwrap();
        }

        fn read(&self, relative: &str) -> Option<String> {
            fs::read_to_string(self.work_dir.join(relative)).ok()
        }
    }

    impl Drop for TestDirs {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn restore_reverts_modified_deleted_and_added_files() {
        let dirs = TestDirs::new("restore");
        dirs.write("src/app.txt", "до хода");
        dirs.write("keep.txt", "не трогали");
        dirs.write("gone.txt", "был до хода");
        let pre = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "session-1",
            "turn-1",
        )
        .unwrap();
        assert_eq!(pre.file_count, 3);
        assert_eq!(pre.changed_files, None);

        dirs.write("src/app.txt", "после хода");
        fs::remove_file(dirs.work_dir.join("gone.txt")).unwrap();
        dirs.write("src/new.txt", "новый файл хода");
        let post = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Post,
            "session-1",
            "turn-1",
        )
        .unwrap();
        assert_eq!(post.file_count, 3);
        assert_eq!(post.changed_files, Some(3));

        let plan = restore_plan(&dirs.data_dir, &dirs.cwd(), &pre.id, RestoreScope::All).unwrap();
        assert!(plan.has_post_snapshot);
        assert!(plan.conflicts.is_empty());
        assert_eq!(plan.files.len(), 3);
        assert!(plan
            .files
            .iter()
            .any(|step| step.path == "src/new.txt" && step.action == RestoreAction::Remove));
        assert!(plan
            .files
            .iter()
            .any(|step| step.path == "src/app.txt" && step.action == RestoreAction::Restore));

        let outcome =
            restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &pre.id, false, RestoreScope::All).unwrap();
        assert!(outcome.done);
        assert_eq!(outcome.restored, 2);
        assert_eq!(outcome.removed, 1);
        assert_eq!(dirs.read("src/app.txt").as_deref(), Some("до хода"));
        assert_eq!(dirs.read("gone.txt").as_deref(), Some("был до хода"));
        assert_eq!(dirs.read("keep.txt").as_deref(), Some("не трогали"));
        assert!(dirs.read("src/new.txt").is_none());

        // Откат сам стал автоснимком: его можно вернуть.
        let items = list_checkpoints(&dirs.data_dir, &dirs.cwd(), Some("session-1")).unwrap();
        assert_eq!(items.len(), 3);
        let auto = items
            .iter()
            .find(|item| item.kind == CheckpointKind::Auto)
            .unwrap();
        let undo =
            restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &auto.id, true, RestoreScope::All).unwrap();
        assert!(undo.done);
        assert_eq!(dirs.read("src/app.txt").as_deref(), Some("после хода"));
        assert_eq!(dirs.read("src/new.txt").as_deref(), Some("новый файл хода"));
        assert!(dirs.read("gone.txt").is_none());
    }

    #[test]
    fn post_checkpoint_counts_changed_files_of_turn() {
        let dirs = TestDirs::new("changed");
        dirs.write("a.txt", "один");
        let pre = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "session-1",
            "turn-1",
        )
        .unwrap();
        let unchanged = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Post,
            "session-1",
            "turn-1",
        )
        .unwrap();
        assert_eq!(unchanged.changed_files, Some(0));
        dirs.write("a.txt", "два");
        dirs.write("b.txt", "новый");
        let post = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Post,
            "session-1",
            "turn-1",
        )
        .unwrap();
        assert_eq!(post.changed_files, Some(2));
        let items = list_checkpoints(&dirs.data_dir, &dirs.cwd(), Some("session-1")).unwrap();
        let listed = items.iter().find(|item| item.id == pre.id).unwrap();
        assert_eq!(listed.changed_files, None);
    }

    #[test]
    fn restore_refuses_foreign_changes_without_force() {
        let dirs = TestDirs::new("conflict");
        dirs.write("src/app.txt", "v1");
        let pre = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "session-2",
            "turn-1",
        )
        .unwrap();
        dirs.write("src/app.txt", "v2 от агента");
        create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Post,
            "session-2",
            "turn-1",
        )
        .unwrap();
        // Правка после конца хода: ее нельзя затереть молча.
        dirs.write("src/app.txt", "v3 вручную");

        let plan = restore_plan(&dirs.data_dir, &dirs.cwd(), &pre.id, RestoreScope::All).unwrap();
        assert!(plan.has_post_snapshot);
        assert_eq!(plan.conflicts.len(), 1);
        assert_eq!(plan.conflicts[0].path, "src/app.txt");

        let refused = restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &pre.id, false, RestoreScope::All).unwrap();
        assert!(!refused.done);
        assert_eq!(refused.conflicts.len(), 1);
        assert_eq!(dirs.read("src/app.txt").as_deref(), Some("v3 вручную"));

        let forced = restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &pre.id, true, RestoreScope::All).unwrap();
        assert!(forced.done);
        assert_eq!(dirs.read("src/app.txt").as_deref(), Some("v1"));
    }

    #[test]
    fn turn_scope_restores_only_files_of_the_turn() {
        let dirs = TestDirs::new("turn-scope");
        dirs.write("a.txt", "a1");
        dirs.write("b.txt", "b1");
        dirs.write("gone.txt", "g1");
        let pre = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "session-3",
            "turn-1",
        )
        .unwrap();
        // Первый ход трогает a.txt, создает new.txt и удаляет gone.txt.
        dirs.write("a.txt", "a2");
        dirs.write("new.txt", "n1");
        fs::remove_file(dirs.work_dir.join("gone.txt")).unwrap();
        create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Post,
            "session-3",
            "turn-1",
        )
        .unwrap();
        // Следующий ход меняет b.txt и снова трогает a.txt.
        dirs.write("b.txt", "b2");
        dirs.write("a.txt", "a3");

        let plan = restore_plan(&dirs.data_dir, &dirs.cwd(), &pre.id, RestoreScope::Turn).unwrap();
        assert!(plan.can_restore_turn);
        let paths: Vec<&str> = plan.files.iter().map(|step| step.path.as_str()).collect();
        assert_eq!(paths.len(), 3);
        assert!(paths.contains(&"a.txt"));
        assert!(paths.contains(&"new.txt"));
        assert!(paths.contains(&"gone.txt"));
        assert!(!paths.contains(&"b.txt"));
        // a.txt правился и после конца хода - это поздняя правка.
        assert_eq!(plan.conflicts.len(), 1);
        assert_eq!(plan.conflicts[0].path, "a.txt");

        let refused =
            restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &pre.id, false, RestoreScope::Turn)
                .unwrap();
        assert!(!refused.done);
        assert_eq!(refused.conflicts.len(), 1);

        let forced =
            restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &pre.id, true, RestoreScope::Turn)
                .unwrap();
        assert!(forced.done);
        assert_eq!(forced.restored, 2);
        assert_eq!(forced.removed, 1);
        assert_eq!(dirs.read("a.txt").as_deref(), Some("a1"));
        assert!(dirs.read("new.txt").is_none());
        assert_eq!(dirs.read("gone.txt").as_deref(), Some("g1"));
        // Правка следующего хода в другом файле осталась.
        assert_eq!(dirs.read("b.txt").as_deref(), Some("b2"));
    }

    #[test]
    fn pre_without_post_cannot_restore_turn_and_needs_force_for_all() {
        let dirs = TestDirs::new("no-post");
        dirs.write("a.txt", "a1");
        let pre = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "session-4",
            "turn-1",
        )
        .unwrap();
        dirs.write("a.txt", "a2");

        let plan = restore_plan(&dirs.data_dir, &dirs.cwd(), &pre.id, RestoreScope::All).unwrap();
        assert!(!plan.has_post_snapshot);
        assert!(!plan.can_restore_turn);
        assert!(restore_plan(&dirs.data_dir, &dirs.cwd(), &pre.id, RestoreScope::Turn).is_err());

        let refused =
            restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &pre.id, false, RestoreScope::All)
                .unwrap();
        assert!(!refused.done);
        assert_eq!(dirs.read("a.txt").as_deref(), Some("a2"));

        let forced =
            restore_checkpoint(&dirs.data_dir, &dirs.cwd(), &pre.id, true, RestoreScope::All)
                .unwrap();
        assert!(forced.done);
        assert_eq!(dirs.read("a.txt").as_deref(), Some("a1"));

        // Для снимка "после" откатить только ход нельзя.
        let post = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Post,
            "session-4",
            "turn-2",
        )
        .unwrap();
        assert!(restore_plan(&dirs.data_dir, &dirs.cwd(), &post.id, RestoreScope::Turn).is_err());
    }

    #[test]
    fn list_filters_by_session_and_skips_missing_repository() {
        let dirs = TestDirs::new("list");
        assert!(list_checkpoints(&dirs.data_dir, &dirs.cwd(), None).unwrap().is_empty());
        dirs.write("a.txt", "a");
        create_checkpoint(&dirs.data_dir, &dirs.cwd(), CheckpointKind::Pre, "s1", "t1").unwrap();
        create_checkpoint(&dirs.data_dir, &dirs.cwd(), CheckpointKind::Pre, "s2", "t2").unwrap();
        let all = list_checkpoints(&dirs.data_dir, &dirs.cwd(), None).unwrap();
        assert_eq!(all.len(), 2);
        let only_s1 = list_checkpoints(&dirs.data_dir, &dirs.cwd(), Some("s1")).unwrap();
        assert_eq!(only_s1.len(), 1);
        assert_eq!(only_s1[0].session_id, "s1");
        assert_eq!(only_s1[0].file_count, 1);
        assert!(restore_plan(&dirs.data_dir, &dirs.cwd(), "не-хеш", RestoreScope::All).is_err());
    }

    #[test]
    fn diff_lists_changed_files_with_stats_and_patch() {
        let dirs = TestDirs::new("diff");
        dirs.write("src/app.txt", "строка 1\nстрока 2\n");
        dirs.write("gone.txt", "был");
        dirs.write("keep.txt", "не трогали");
        let pre = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "session-1",
            "turn-1",
        )
        .unwrap();

        dirs.write("src/app.txt", "строка 1\nстрока 2 изменена\nстрока 3\n");
        fs::remove_file(dirs.work_dir.join("gone.txt")).unwrap();
        dirs.write("src/new.txt", "совсем новый\n");
        let post = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Post,
            "session-1",
            "turn-1",
        )
        .unwrap();

        let summary = diff_checkpoints(&dirs.data_dir, &dirs.cwd(), &pre.id, Some(&post.id)).unwrap();
        assert_eq!(summary.files.len(), 3);
        let modified = summary.files.iter().find(|file| file.path == "src/app.txt").unwrap();
        assert_eq!(modified.kind, "modified");
        assert_eq!(modified.added, 2);
        assert_eq!(modified.removed, 1);
        assert!(modified.diff.contains("+строка 3"));
        let deleted = summary.files.iter().find(|file| file.path == "gone.txt").unwrap();
        assert_eq!(deleted.kind, "deleted");
        assert_eq!(deleted.removed, 1);
        let added = summary.files.iter().find(|file| file.path == "src/new.txt").unwrap();
        assert_eq!(added.kind, "added");
        assert_eq!(added.added, 1);
        assert_eq!(summary.added, 3);
        assert_eq!(summary.removed, 2);

        // Без to сравнивается с текущим состоянием: после поста ничего не менялось.
        let current = diff_checkpoints(&dirs.data_dir, &dirs.cwd(), &pre.id, None).unwrap();
        assert_eq!(current.files.len(), 3);
        // Из снимка в него же - пусто.
        let empty = diff_checkpoints(&dirs.data_dir, &dirs.cwd(), &post.id, None).unwrap();
        assert!(empty.files.is_empty());
        assert_eq!(empty.added, 0);
    }

    #[test]
    fn restore_single_file_reverts_only_that_file() {
        let dirs = TestDirs::new("file-restore");
        dirs.write("src/app.txt", "до");
        dirs.write("other.txt", "тоже до");
        let pre = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "session-1",
            "turn-1",
        )
        .unwrap();
        dirs.write("src/app.txt", "после");
        dirs.write("other.txt", "тоже после");
        dirs.write("fresh.txt", "новый");

        let outcome = restore_checkpoint_file(&dirs.data_dir, &dirs.cwd(), &pre.id, "src/app.txt").unwrap();
        assert!(outcome.changed);
        assert!(!outcome.removed);
        assert_eq!(dirs.read("src/app.txt").as_deref(), Some("до"));
        assert_eq!(dirs.read("other.txt").as_deref(), Some("тоже после"));

        let removed = restore_checkpoint_file(&dirs.data_dir, &dirs.cwd(), &pre.id, "fresh.txt").unwrap();
        assert!(removed.changed);
        assert!(removed.removed);
        assert!(dirs.read("fresh.txt").is_none());

        let unchanged = restore_checkpoint_file(&dirs.data_dir, &dirs.cwd(), &pre.id, "other.txt").unwrap();
        assert!(unchanged.changed);
        assert_eq!(dirs.read("other.txt").as_deref(), Some("тоже до"));

        // Перед перезаписью файла сохраняется автоснимок: откат обратим.
        let items = list_checkpoints(&dirs.data_dir, &dirs.cwd(), Some("session-1")).unwrap();
        assert!(items.iter().any(|item| item.kind == CheckpointKind::Auto));

        assert!(restore_checkpoint_file(&dirs.data_dir, &dirs.cwd(), &pre.id, "../escape.txt").is_err());
        assert!(restore_checkpoint_file(&dirs.data_dir, &dirs.cwd(), &pre.id, "C:/abs.txt").is_err());
    }

    #[test]
    fn list_limit_applies_after_session_filter() {
        let dirs = TestDirs::new("list-limit");
        dirs.write("a.txt", "a");
        let mine =
            create_checkpoint(&dirs.data_dir, &dirs.cwd(), CheckpointKind::Pre, "mine", "t0")
                .unwrap();
        for index in 0..70 {
            dirs.write("a.txt", &format!("other {index}"));
            create_checkpoint(
                &dirs.data_dir,
                &dirs.cwd(),
                CheckpointKind::Pre,
                "other",
                &format!("t{index}"),
            )
            .unwrap();
        }
        let items = list_checkpoints(&dirs.data_dir, &dirs.cwd(), Some("mine")).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, mine.id);
        let all = list_checkpoints(&dirs.data_dir, &dirs.cwd(), None).unwrap();
        assert_eq!(all.len(), LIST_LIMIT);
    }

    #[test]
    fn snapshot_skips_ignored_files_and_own_git_dir() {
        let dirs = TestDirs::new("ignore");
        dirs.write(".gitignore", "node_modules/\n");
        dirs.write("src/main.ts", "export {};");
        dirs.write("node_modules/pkg/index.js", "module.exports = 1;");
        dirs.write(".git/config", "[core]\n");
        let info = create_checkpoint(
            &dirs.data_dir,
            &dirs.cwd(),
            CheckpointKind::Pre,
            "s1",
            "t1",
        )
        .unwrap();
        assert_eq!(info.file_count, 2);
    }
}
