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
    pub fn answer(&self, session_id: &str, allow: bool) -> Result<Value, String> {
        let pending = self.pending_for(session_id)?;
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
