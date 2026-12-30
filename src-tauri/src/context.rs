//! Общий контекст бэкенда: менеджер процессов Claude, рабочее пространство,
//! подключенные удаленно клиенты и каталог данных приложения. Его получают и
//! команды окна Tauri, и веб-сервер: логика команд не зависит от того, с
//! какого устройства пришел вызов.

use std::path::PathBuf;
use std::sync::Arc;

use crate::autonomy::AutonomyManager;
use crate::claude::session_process::SessionProcessManager;
use crate::history_search::HistorySearch;
use crate::message_origins::MessageOrigins;
use crate::push::PushManager;
use crate::quick_actions::QuickActions;
use crate::remote_clients::RemoteClients;
use crate::session_titles::{SessionTitleChange, SessionTitles};
use crate::workspace::Workspace;

/// То, что нужно командам ядра помимо аргументов вызова.
pub struct AppContext {
    /// Живые процессы сессий: одни и те же для окна и веб-клиентов.
    pub manager: Arc<SessionProcessManager>,
    /// Автопилот сессий: общее состояние для окна и всех устройств.
    pub autonomy: Arc<AutonomyManager>,
    /// Общий список закрепленных вкладок для всех устройств.
    pub workspace: Arc<Workspace>,
    /// Общие ручные имена сессий: видны окну и всем веб-клиентам.
    pub titles: Arc<SessionTitles>,
    /// Кто из удаленных клиентов сейчас онлайн.
    pub remote_clients: Arc<RemoteClients>,
    /// С какого устройства отправлено сообщение (по uuid сообщения).
    pub origins: Arc<MessageOrigins>,
    /// Пуши на телефон через ntfy: настройки и отправка.
    pub pushes: Arc<PushManager>,
    /// Поиск по всей истории сессий: локальный индекс транскриптов.
    pub search: Arc<HistorySearch>,
    /// Одноразовые быстрые ответы из пуша на телефон (B15).
    pub quick_actions: Arc<QuickActions>,
    /// Каталог данных приложения (модели голоса, веб-конфиг и сертификаты).
    pub data_dir: PathBuf,
}

impl AppContext {
    pub fn new(data_dir: PathBuf) -> Self {
        // Каталог создается заранее: без него не запишутся ни веб-конфиг,
        // ни рабочее пространство, ни модели голоса при первом запуске.
        let _ = std::fs::create_dir_all(&data_dir);
        let workspace = Arc::new(Workspace::new(&data_dir));
        let titles = Arc::new(SessionTitles::new());
        let origins = Arc::new(MessageOrigins::load(&data_dir));
        let manager = Arc::new(SessionProcessManager::with_origins(Arc::clone(&origins)));
        // Файлы --mcp-config сессий пишутся в каталог данных приложения.
        manager.set_state_dir(data_dir.clone());
        let pushes = Arc::new(PushManager::new(&data_dir));
        let search = Arc::new(HistorySearch::new(&data_dir));
        let quick_actions = Arc::new(QuickActions::new());
        // Автопилот и менеджер процессов ссылаются друг на друга: первый шлет
        // продолжения и interrupt через менеджер, второй сообщает ему о result.
        let autonomy = Arc::new(AutonomyManager::new(&data_dir));
        autonomy.attach_process(Arc::clone(&manager));
        manager.set_autonomy(Arc::clone(&autonomy));
        Self {
            manager,
            autonomy,
            workspace,
            titles,
            remote_clients: Arc::new(RemoteClients::default()),
            origins,
            pushes,
            search,
            quick_actions,
            data_dir,
        }
    }

    /// Ручное имя сессии с любого устройства. Имя ведет сам Claude Code:
    /// у живого процесса просим /rename, у спящего пишем запись custom-title
    /// в транскрипт тем же форматом, что и CLI.
    pub fn rename_session(&self, session_id: &str, title: &str) -> Result<(), String> {
        if session_id.is_empty()
            || !session_id.chars().all(|symbol| symbol.is_ascii_alphanumeric() || symbol == '-')
        {
            return Err("Некорректный идентификатор сессии".to_string());
        }
        // Имя уходит в CLI одной строкой и в JSON транскрипта.
        let cleaned = title.replace(['\n', '\r'], " ");
        let trimmed = cleaned.trim();
        if trimmed.is_empty() {
            return Err("Пустое имя сессии".to_string());
        }
        if trimmed.chars().count() > 200 {
            return Err("Слишком длинное имя сессии".to_string());
        }
        if self.manager.is_live(session_id) {
            self.manager.send_slash_command(session_id, &format!("/rename {trimmed}"))?;
        } else {
            crate::claude::session_store::write_custom_title(session_id, trimmed)?;
        }
        self.titles.notify(SessionTitleChange {
            id: session_id.to_string(),
            title: trimmed.to_string(),
        });
        // Закрепленная вкладка в пространстве носит то же имя.
        let _ = self.workspace.rename(session_id, trimmed);
        Ok(())
    }

    /// Каталог голосовых моделей tinyasr; создается при первом обращении.
    pub fn models_dir(&self) -> Result<PathBuf, String> {
        let dir = self.data_dir.join("models");
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        Ok(dir)
    }
}
