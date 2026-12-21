//! Удаленные веб-клиенты онлайн: кто подключен, с какого адреса и когда.
//! Хост видит их в статус-баре окна: изменения уходят подписчикам (окно
//! Tauri получает событие, остальные устройства при желании - тоже).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteClient {
    pub client_id: String,
    pub ip: String,
    pub user_agent: String,
    pub connected_at_ms: i64,
}

/// Получатель изменений списка подключенных клиентов.
pub trait RemoteClientsSink: Send + Sync {
    fn clients_changed(&self, clients: &[RemoteClient]);
}

#[derive(Default)]
pub struct RemoteClients {
    clients: Mutex<HashMap<String, RemoteClient>>,
    sinks: Mutex<Vec<Arc<dyn RemoteClientsSink>>>,
}

impl RemoteClients {
    pub fn subscribe(&self, sink: Arc<dyn RemoteClientsSink>) {
        self.sinks.lock().unwrap().push(sink);
    }

    /// Клиент подключился (или переподключился с тем же id вкладки): адрес и
    /// браузер обновляются, время первого подключения сохраняется.
    pub fn connect(&self, client_id: &str, ip: String, user_agent: String) {
        {
            let mut clients = self.clients.lock().unwrap();
            let connected_at_ms = clients
                .get(client_id)
                .map(|client| client.connected_at_ms)
                .unwrap_or_else(now_millis);
            clients.insert(
                client_id.to_string(),
                RemoteClient {
                    client_id: client_id.to_string(),
                    ip,
                    user_agent,
                    connected_at_ms,
                },
            );
        }
        self.notify();
    }

    pub fn disconnect(&self, client_id: &str) {
        let removed = self.clients.lock().unwrap().remove(client_id).is_some();
        if removed {
            self.notify();
        }
    }

    pub fn get(&self, client_id: &str) -> Option<RemoteClient> {
        self.clients.lock().unwrap().get(client_id).cloned()
    }

    pub fn snapshot(&self) -> Vec<RemoteClient> {
        let mut clients: Vec<RemoteClient> = self.clients.lock().unwrap().values().cloned().collect();
        clients.sort_by_key(|client| client.connected_at_ms);
        clients
    }

    fn notify(&self) {
        let clients = self.snapshot();
        let sinks: Vec<Arc<dyn RemoteClientsSink>> = self.sinks.lock().unwrap().clone();
        for sink in sinks {
            sink.clients_changed(&clients);
        }
    }
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct RecordingSink {
        seen: Mutex<Vec<Vec<RemoteClient>>>,
    }

    impl RemoteClientsSink for RecordingSink {
        fn clients_changed(&self, clients: &[RemoteClient]) {
            self.seen.lock().unwrap().push(clients.to_vec());
        }
    }

    #[test]
    fn connect_reconnect_and_disconnect_notify_sinks() {
        let registry = RemoteClients::default();
        let sink = Arc::new(RecordingSink { seen: Mutex::new(Vec::new()) });
        registry.subscribe(sink.clone());
        registry.connect("phone", "192.168.0.5".to_string(), "Chrome".to_string());
        let first_at = registry.get("phone").unwrap().connected_at_ms;
        // Переподключение той же вкладки не плодит дубль и хранит время старта.
        registry.connect("phone", "192.168.0.5".to_string(), "Chrome 2".to_string());
        assert_eq!(registry.snapshot().len(), 1);
        assert_eq!(registry.get("phone").unwrap().connected_at_ms, first_at);
        assert_eq!(registry.get("phone").unwrap().user_agent, "Chrome 2");
        registry.disconnect("phone");
        assert!(registry.snapshot().is_empty());
        assert_eq!(sink.seen.lock().unwrap().len(), 3);
    }
}
