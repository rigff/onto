//! Происхождение пользовательских сообщений: какое удаленное устройство
//! отправило сообщение. Ключ - uuid сообщения из потока и транскрипта;
//! хранится рядом с данными приложения, чтобы метки переживали перезапуск
//! и перезагрузку страницы.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::models::MessageOrigin;

const ORIGINS_FILE: &str = "message-origins.json";
/// Сколько последних сообщений помним: у старых записей метка не нужна.
const MAX_ORIGINS: usize = 2000;

#[derive(Default)]
pub struct MessageOrigins {
    /// None - хранилище только в памяти (тесты, контекст без диска).
    path: Option<PathBuf>,
    origins: Mutex<HashMap<String, MessageOrigin>>,
}

impl MessageOrigins {
    pub fn load(data_dir: &Path) -> Self {
        let path = data_dir.join(ORIGINS_FILE);
        let origins = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        Self { path: Some(path), origins: Mutex::new(origins) }
    }

    /// Запоминает происхождение сообщения и сохраняет карту на диск.
    pub fn record(&self, uuid: &str, origin: MessageOrigin) {
        let mut origins = self.origins.lock().unwrap();
        origins.insert(uuid.to_string(), origin);
        if origins.len() > MAX_ORIGINS {
            // Порядок HashMap произволен: чистим часть записей, чтобы файл
            // не рос бесконечно на длинной истории переписки.
            let excess = origins.len() - MAX_ORIGINS / 2;
            let stale: Vec<String> = origins.keys().take(excess).cloned().collect();
            for key in stale {
                origins.remove(&key);
            }
        }
        if let Some(path) = &self.path {
            let saved = serde_json::to_string(&*origins);
            if let Ok(text) = saved {
                let temp_path = path.with_extension("json.part");
                if std::fs::write(&temp_path, text).is_ok() {
                    let _ = std::fs::rename(&temp_path, path);
                }
            }
        }
    }

    pub fn get(&self, uuid: &str) -> Option<MessageOrigin> {
        self.origins.lock().unwrap().get(uuid).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn record_is_remembered_across_reload() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("onto-origins-{}-{unique}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let origins = MessageOrigins::load(&dir);
        origins.record(
            "uuid-1",
            MessageOrigin { ip: "192.168.0.196".to_string(), user_agent: "Chrome".to_string() },
        );
        let loaded = MessageOrigins::load(&dir);
        assert_eq!(loaded.get("uuid-1").map(|origin| origin.ip), Some("192.168.0.196".to_string()));
        assert!(loaded.get("uuid-2").is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
