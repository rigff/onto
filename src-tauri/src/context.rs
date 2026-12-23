//! Общий контекст бэкенда: менеджер процессов Claude, рабочее пространство,
//! подключенные удаленно клиенты и каталог данных приложения. Его получают и
//! команды окна Tauri, и веб-сервер: логика команд не зависит от того, с
//! какого устройства пришел вызов.

use std::path::PathBuf;
use std::sync::Arc;

use crate::claude::session_process::SessionProcessManager;
use crate::message_origins::MessageOrigins;
use crate::remote_clients::RemoteClients;
use crate::session_titles::{SessionTitleChange, SessionTitles};
use crate::workspace::Workspace;

/// То, что нужно командам ядра помимо аргументов вызова.
pub struct AppContext {
    /// Живые процессы сессий: одни и те же для окна и веб-клиентов.
    pub manager: Arc<SessionProcessManager>,
    /// Общий список закрепленных вкладок для всех устройств.
    pub workspace: Arc<Workspace>,
    /// Общие ручные имена сессий: видны окну и всем веб-клиентам.
    pub titles: Arc<SessionTitles>,
    /// Кто из удаленных клиентов сейчас онлайн.
    pub remote_clients: Arc<RemoteClients>,
    /// С какого устройства отправлено сообщение (по uuid сообщения).
    pub origins: Arc<MessageOrigins>,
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
        Self {
            manager: Arc::new(SessionProcessManager::with_origins(Arc::clone(&origins))),
            workspace,
            titles,
            remote_clients: Arc::new(RemoteClients::default()),
            origins,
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
