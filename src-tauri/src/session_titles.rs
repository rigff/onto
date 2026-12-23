//! Служебные уведомления об изменении имени сессии. Само имя хранится там,
//! где его ведет Claude Code: в транскрипте записью custom-title. Этот модуль
//! только рассылает событие окну и веб-клиентам, чтобы список обновился сразу.

use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

/// Изменение имени сессии для рассылки окну и веб-клиентам.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTitleChange {
    pub id: String,
    pub title: String,
}

/// Получатель изменений имен: окно Tauri или веб-сокеты.
pub trait SessionTitlesSink: Send + Sync {
    fn titles_changed(&self, change: &SessionTitleChange);
}

#[derive(Default)]
pub struct SessionTitles {
    sinks: Mutex<Vec<Arc<dyn SessionTitlesSink>>>,
}

impl SessionTitles {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn subscribe(&self, sink: Arc<dyn SessionTitlesSink>) {
        self.sinks.lock().unwrap().push(sink);
    }

    /// Оповещает подписчиков; само имя к этому моменту уже записано в транскрипт.
    pub fn notify(&self, change: SessionTitleChange) {
        let sinks: Vec<Arc<dyn SessionTitlesSink>> = self.sinks.lock().unwrap().clone();
        for sink in sinks {
            sink.titles_changed(&change);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct RecordingSink {
        seen: Mutex<Vec<SessionTitleChange>>,
    }

    impl SessionTitlesSink for RecordingSink {
        fn titles_changed(&self, change: &SessionTitleChange) {
            self.seen.lock().unwrap().push(change.clone());
        }
    }

    #[test]
    fn notify_reaches_every_subscriber() {
        let titles = SessionTitles::new();
        let sink = Arc::new(RecordingSink { seen: Mutex::new(Vec::new()) });
        titles.subscribe(sink.clone());
        titles.notify(SessionTitleChange { id: "a-1".to_string(), title: "Имя".to_string() });
        assert_eq!(sink.seen.lock().unwrap().len(), 1);
        assert_eq!(sink.seen.lock().unwrap()[0].title, "Имя");
    }
}
