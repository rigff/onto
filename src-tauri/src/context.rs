//! Общий контекст бэкенда: менеджер процессов Claude, рабочее пространство,
//! подключенные удаленно клиенты и каталог данных приложения. Его получают и
//! команды окна Tauri, и веб-сервер: логика команд не зависит от того, с
//! какого устройства пришел вызов.

use std::path::PathBuf;
use std::sync::Arc;

use crate::claude::session_process::SessionProcessManager;
use crate::message_origins::MessageOrigins;
use crate::remote_clients::RemoteClients;
use crate::workspace::Workspace;

/// То, что нужно командам ядра помимо аргументов вызова.
pub struct AppContext {
    /// Живые процессы сессий: одни и те же для окна и веб-клиентов.
    pub manager: Arc<SessionProcessManager>,
    /// Общий список закрепленных вкладок для всех устройств.
    pub workspace: Arc<Workspace>,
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
        let origins = Arc::new(MessageOrigins::load(&data_dir));
        Self {
            manager: Arc::new(SessionProcessManager::with_origins(Arc::clone(&origins))),
            workspace,
            remote_clients: Arc::new(RemoteClients::default()),
            origins,
            data_dir,
        }
    }

    /// Каталог голосовых моделей tinyasr; создается при первом обращении.
    pub fn models_dir(&self) -> Result<PathBuf, String> {
        let dir = self.data_dir.join("models");
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        Ok(dir)
    }
}
