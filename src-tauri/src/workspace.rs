//! Рабочее пространство хоста: список закрепленных вкладок окна на основной
//! машине. Хранится в app_data/workspace.json; все устройства видят один и
//! тот же список, а новая сессия, начатая с телефона, добавляет в него свою
//! вкладку через веб-API.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

const WORKSPACE_FILE: &str = "workspace.json";
/// Потолок открытых вкладок: защита от случайного разрастания списка.
const MAX_TABS: usize = 100;

/// Закрепленная вкладка общего рабочего пространства.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTab {
    pub id: String,
    pub cwd: String,
    #[serde(default)]
    pub title: String,
}

/// Получатель изменений списка вкладок: окно Tauri или веб-сокеты.
pub trait WorkspaceSink: Send + Sync {
    fn tabs_changed(&self, tabs: &[WorkspaceTab]);
}

pub struct Workspace {
    path: PathBuf,
    tabs: Mutex<Vec<WorkspaceTab>>,
    /// Сериализует изменения: чтение-изменение-запись идут по одному.
    change: Mutex<()>,
    sinks: Mutex<Vec<Arc<dyn WorkspaceSink>>>,
}

impl Workspace {
    pub fn new(data_dir: &Path) -> Self {
        let path = data_dir.join(WORKSPACE_FILE);
        let tabs = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<WorkspaceTab>>(&text).ok())
            .unwrap_or_default();
        Self {
            path,
            tabs: Mutex::new(tabs),
            change: Mutex::new(()),
            sinks: Mutex::new(Vec::new()),
        }
    }

    pub fn snapshot(&self) -> Vec<WorkspaceTab> {
        self.tabs.lock().unwrap().clone()
    }

    /// Подписка на изменения (окно Tauri, веб-сокеты).
    pub fn subscribe(&self, sink: Arc<dyn WorkspaceSink>) {
        self.sinks.lock().unwrap().push(sink);
    }

    /// Добавляет вкладку; повторное добавление той же сессии не дублирует
    /// ее, а обновляет каталог и имя.
    pub fn add(&self, tab: WorkspaceTab) -> Result<Vec<WorkspaceTab>, String> {
        if !is_valid_session_id(&tab.id) || tab.cwd.trim().is_empty() {
            return Err("Некорректная вкладка рабочего пространства".to_string());
        }
        self.mutate(|tabs| {
            if let Some(existing) = tabs.iter_mut().find(|candidate| candidate.id == tab.id) {
                existing.cwd = tab.cwd.clone();
                if !tab.title.trim().is_empty() {
                    existing.title = tab.title.clone();
                }
                return;
            }
            if tabs.len() < MAX_TABS {
                tabs.push(tab.clone());
            }
        })
    }

    pub fn remove(&self, id: &str) -> Result<Vec<WorkspaceTab>, String> {
        self.mutate(|tabs| tabs.retain(|tab| tab.id != id))
    }

    pub fn rename(&self, id: &str, title: &str) -> Result<Vec<WorkspaceTab>, String> {
        let title = title.trim();
        if title.is_empty() {
            return Err("Пустое имя вкладки".to_string());
        }
        let _guard = self.change.lock().unwrap();
        let mut updated = self.snapshot();
        let Some(tab) = updated.iter_mut().find(|tab| tab.id == id) else {
            return Ok(updated);
        };
        if tab.title == title {
            return Ok(updated);
        }
        tab.title = title.to_string();
        self.commit(updated)
    }

    /// Полная замена списка: переезд вкладок окна из старого localStorage.
    pub fn replace(&self, mut tabs: Vec<WorkspaceTab>) -> Result<Vec<WorkspaceTab>, String> {
        tabs.retain(|tab| is_valid_session_id(&tab.id) && !tab.cwd.trim().is_empty());
        tabs.truncate(MAX_TABS);
        let _guard = self.change.lock().unwrap();
        self.commit(tabs)
    }

    fn mutate(&self, change: impl FnOnce(&mut Vec<WorkspaceTab>)) -> Result<Vec<WorkspaceTab>, String> {
        // Замок изменений держится до конца записи: параллельные операции
        // не затрут друг друга, хотя окно и телефон меняют список редко.
        let _guard = self.change.lock().unwrap();
        let mut updated = self.snapshot();
        change(&mut updated);
        self.commit(updated)
    }

    /// Сохраняет список на диск и рассылает всем подписчикам; при ошибке
    /// записи память не меняется, чтобы не разойтись с файлом.
    fn commit(&self, updated: Vec<WorkspaceTab>) -> Result<Vec<WorkspaceTab>, String> {
        let text = serde_json::to_string_pretty(&updated).map_err(|error| error.to_string())?;
        let temp_path = self.path.with_extension("json.part");
        std::fs::write(&temp_path, text).map_err(|error| error.to_string())?;
        std::fs::rename(&temp_path, &self.path).map_err(|error| error.to_string())?;
        *self.tabs.lock().unwrap() = updated.clone();
        let sinks: Vec<Arc<dyn WorkspaceSink>> = self.sinks.lock().unwrap().clone();
        for sink in sinks {
            sink.tabs_changed(&updated);
        }
        Ok(updated)
    }
}

/// Идентификатор сессии: uuid-подобная строка без разделителей пути.
fn is_valid_session_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|symbol| symbol.is_ascii_alphanumeric() || symbol == '-')
}

#[cfg(test)]
mod tests {
    use super::*;

    struct RecordingSink {
        seen: Mutex<Vec<Vec<WorkspaceTab>>>,
    }

    impl WorkspaceSink for RecordingSink {
        fn tabs_changed(&self, tabs: &[WorkspaceTab]) {
            self.seen.lock().unwrap().push(tabs.to_vec());
        }
    }

    fn temp_workspace(name: &str) -> (Workspace, PathBuf) {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("onto-workspace-{name}-{}-{unique}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        (Workspace::new(&dir), dir)
    }

    fn tab(id: &str, title: &str) -> WorkspaceTab {
        WorkspaceTab {
            id: id.to_string(),
            cwd: "D:\\work".to_string(),
            title: title.to_string(),
        }
    }

    #[test]
    fn add_deduplicates_and_broadcasts_saved_list() {
        let (workspace, dir) = temp_workspace("add");
        let sink = Arc::new(RecordingSink { seen: Mutex::new(Vec::new()) });
        workspace.subscribe(sink.clone());
        workspace.add(tab("a-1", "Первая")).unwrap();
        workspace.add(tab("a-1", "Новое имя")).unwrap();
        workspace.add(tab("a-2", "Вторая")).unwrap();
        let snapshot = workspace.snapshot();
        assert_eq!(snapshot.len(), 2);
        assert_eq!(snapshot[0].title, "Новое имя");
        assert_eq!(sink.seen.lock().unwrap().len(), 3);
        // Список переживает перезапуск: читается из файла заново.
        assert_eq!(Workspace::new(&dir).snapshot(), snapshot);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn remove_and_rename_change_only_target_tab() {
        let (workspace, dir) = temp_workspace("remove");
        workspace.add(tab("a-1", "Первая")).unwrap();
        workspace.add(tab("a-2", "Вторая")).unwrap();
        workspace.rename("a-2", "Переименована").unwrap();
        assert_eq!(workspace.snapshot()[1].title, "Переименована");
        workspace.remove("a-1").unwrap();
        let remaining = workspace.snapshot();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "a-2");
        assert!(workspace.rename("a-2", "  ").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn add_rejects_bad_ids_and_replace_filters_them() {
        let (workspace, dir) = temp_workspace("validate");
        assert!(workspace.add(tab("../evil", "Вредная")).is_err());
        let replaced = workspace
            .replace(vec![tab("a-1", "Норм"), tab("bad/id", "Плохая")])
            .unwrap();
        assert_eq!(replaced.len(), 1);
        assert_eq!(replaced[0].id, "a-1");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
