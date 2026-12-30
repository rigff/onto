//! Одноразовые быстрые действия из пуша на телефон (B15): «Разрешить» и
//! «Отклонить» запрос сессии. Ссылка несет только случайный id: он живет
//! полчаса и сгорает после первого нажатия, поэтому адрес из пуша не дает
//! повторного доступа и не раскрывает код веб-доступа.

use std::collections::HashMap;
use std::sync::Mutex;

pub const QUICK_ACTION_TTL_MS: i64 = 30 * 60 * 1000;
const QUICK_ACTION_ID_BYTES: usize = 16;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuickAction {
    pub session_id: String,
    /// id запроса разрешения, на который выпущена кнопка: старое
    /// уведомление не должно разрешить следующий запрос той же сессии.
    pub request_id: String,
    pub allow: bool,
}

struct StoredAction {
    action: QuickAction,
    expires_at: i64,
}

#[derive(Default)]
pub struct QuickActions {
    inner: Mutex<HashMap<String, StoredAction>>,
}

impl QuickActions {
    pub fn new() -> Self {
        Self::default()
    }

    /// Выпускает действие по id; просроченные записи попутно вычищаются.
    pub fn mint(&self, session_id: &str, request_id: &str, allow: bool, now: i64) -> String {
        let id = random_id();
        let mut inner = self.inner.lock().unwrap();
        inner.retain(|_, stored| stored.expires_at > now);
        inner.insert(
            id.clone(),
            StoredAction {
                action: QuickAction {
                    session_id: session_id.to_string(),
                    request_id: request_id.to_string(),
                    allow,
                },
                expires_at: now + QUICK_ACTION_TTL_MS,
            },
        );
        id
    }

    /// Забирает действие по id: повторное нажатие и просрочка дают None.
    pub fn consume(&self, id: &str, now: i64) -> Option<QuickAction> {
        let mut inner = self.inner.lock().unwrap();
        let stored = inner.remove(id)?;
        if stored.expires_at <= now {
            return None;
        }
        Some(stored.action)
    }
}

fn random_id() -> String {
    let mut bytes = [0u8; QUICK_ACTION_ID_BYTES];
    if getrandom::fill(&mut bytes).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos() as u64)
            .unwrap_or(0);
        bytes[..8].copy_from_slice(&nanos.to_le_bytes());
        bytes[8..].copy_from_slice(&nanos.rotate_left(29).to_le_bytes());
    }
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mint_and_consume_once() {
        let actions = QuickActions::new();
        let allow = actions.mint("s-1", "req-1", true, 1_000);
        let deny = actions.mint("s-1", "req-1", false, 1_000);
        assert_ne!(allow, deny);
        assert_eq!(allow.len(), QUICK_ACTION_ID_BYTES * 2);
        assert_eq!(
            actions.consume(&allow, 1_100),
            Some(QuickAction { session_id: "s-1".into(), request_id: "req-1".into(), allow: true })
        );
        // Второе нажатие той же кнопки уже ничего не делает.
        assert_eq!(actions.consume(&allow, 1_200), None);
        assert_eq!(
            actions.consume(&deny, 1_200),
            Some(QuickAction { session_id: "s-1".into(), request_id: "req-1".into(), allow: false })
        );
        assert_eq!(actions.consume("unknown", 1_200), None);
    }

    #[test]
    fn expired_actions_are_rejected_and_pruned() {
        let actions = QuickActions::new();
        let old = actions.mint("s-1", "req-2", true, 1_000);
        assert_eq!(actions.consume(&old, 1_000 + QUICK_ACTION_TTL_MS), None);
        let stale = actions.mint("s-1", "req-2", true, 1_000);
        let _fresh = actions.mint("s-2", "req-3", false, 1_000 + QUICK_ACTION_TTL_MS + 10);
        // Выпуск нового действия вычищает просроченное.
        assert_eq!(actions.consume(&stale, 1_000 + QUICK_ACTION_TTL_MS + 20), None);
    }
}
