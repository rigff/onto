//! Незакрытые запросы разрешений Claude: Allow возвращает исходный ввод
//! инструмента, Deny и ответы на вопросы строятся по тому же запросу.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::Value;

use super::protocol;

/// Один ожидающий запрос: id для control_response и исходный input.
#[derive(Clone)]
struct PendingPermission {
    request_id: String,
    input: Value,
}

#[derive(Default)]
pub struct PendingPermissions {
    pending: Mutex<HashMap<String, PendingPermission>>,
}

impl PendingPermissions {
    /// Запоминает запрос can_use_tool из потока событий процесса.
    pub fn remember(&self, session_id: &str, request: &Value) {
        let request_id = request.get("request_id").and_then(Value::as_str).unwrap_or_default().to_string();
        let input = request
            .get("request")
            .and_then(|request| request.get("input"))
            .cloned()
            .unwrap_or(Value::Null);
        self.pending.lock().unwrap().insert(session_id.to_string(), PendingPermission { request_id, input });
    }

    /// Allow передает исходный ввод инструмента; Deny не прерывает ход.
    /// expected_request_id - id запроса, на который отвечает удаленная кнопка:
    /// если в сессии уже другой запрос, ответ не уходит чужому разрешению.
    pub fn answer(
        &self,
        session_id: &str,
        allow: bool,
        expected_request_id: Option<&str>,
    ) -> Result<Value, String> {
        let pending = self.pending_for(session_id)?;
        if let Some(expected) = expected_request_id {
            if pending.request_id != expected {
                return Err("Запрос уже неактуален: в сессии ожидает другой запрос".to_string());
            }
        }
        Ok(if allow {
            protocol::permission_allow(&pending.request_id, &pending.input)
        } else {
            protocol::permission_deny(&pending.request_id, "Отклонено пользователем")
        })
    }

    /// Ответы на AskUserQuestion: исходный массив questions возвращается как
    /// есть, answers - карта { текст вопроса: label | "A, B" | свой текст }.
    pub fn answer_question(&self, session_id: &str, answers: Value) -> Result<Value, String> {
        let pending = self.pending_for(session_id)?;
        let questions = pending.input.get("questions").cloned().unwrap_or(Value::Null);
        let updated = serde_json::json!({ "questions": questions, "answers": answers });
        Ok(protocol::permission_allow(&pending.request_id, &updated))
    }

    pub fn forget(&self, session_id: &str) {
        self.pending.lock().unwrap().remove(session_id);
    }

    fn pending_for(&self, session_id: &str) -> Result<PendingPermission, String> {
        self.pending
            .lock()
            .unwrap()
            .get(session_id)
            .cloned()
            .ok_or_else(|| "Нет ожидающего запроса разрешения".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(id: &str, command: &str) -> Value {
        serde_json::json!({
            "request_id": id,
            "request": { "input": { "command": command } }
        })
    }

    #[test]
    fn answer_rejects_stale_request_id() {
        let pending = PendingPermissions::default();
        pending.remember("s-1", &request("req-1", "ls"));
        // В сессии уже следующий запрос, а кнопка старого пуша привязана к req-1.
        pending.remember("s-1", &request("req-2", "rm"));
        assert!(pending.answer("s-1", true, Some("req-1")).is_err());
        let frame = pending.answer("s-1", true, Some("req-2")).unwrap();
        assert_eq!(frame["response"]["request_id"], "req-2");
        // Без ожидания id (окно) отвечает на текущий запрос сессии.
        assert!(pending.answer("s-1", false, None).is_ok());
    }
}
