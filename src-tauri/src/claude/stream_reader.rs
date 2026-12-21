//! Читатели stdout/stderr процесса Claude: каждая строка становится событием
//! для фронтенда. Обертка {kind, data} избавляет фронтенд от парсинга сырого
//! поля type и позволяет добавлять собственные виды событий.

use std::io::{BufRead, BufReader};
use std::process::{ChildStderr, ChildStdout};
use std::sync::Arc;
use std::thread;
use std::thread::JoinHandle;

use serde_json::{json, Value};

use super::protocol;
use super::session_process::{SessionEventBus, SessionProcessManager};
use super::stream_batch::StreamBatcher;
use crate::models::SessionEvent;

/// Читает stdout до EOF и пересылает строки всем подписчикам сессии; частые
/// дельты стрима склеиваются пачками, чтобы не заваливать клиентов событиями.
pub fn spawn_stdout_reader(
    manager: Arc<SessionProcessManager>,
    session_id: String,
    stdout: ChildStdout,
    bus: SessionEventBus,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let emit_session = session_id.clone();
        let batcher = StreamBatcher::new(move |payload: Value| {
            bus.send(SessionEvent { session_id: emit_session.clone(), payload });
        });
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            let mut parsed = serde_json::from_str::<Value>(&line).unwrap_or_else(|_| {
                json!({ "type": "raw", "text": line })
            });
            manager.register_user_echo(&session_id, &mut parsed);
            attach_message_origin(&manager, &mut parsed);
            handle_control_requests(&manager, &session_id, &parsed);
            let kind = envelope_kind(&parsed);
            // Результат закрывает один отправленный ход: состояние нужно
            // бэкенду, чтобы восстановить статус после перезагрузки окна.
            if kind == "result" {
                manager.mark_turn_finished(&session_id);
            }
            batcher.push(kind, parsed);
        }
    })
}

/// stderr не парсится: это диагностика, которую показываем как текст.
pub fn spawn_stderr_reader(session_id: String, stderr: ChildStderr, bus: SessionEventBus) -> JoinHandle<()> {
    thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            let payload = json!({ "kind": "stderr", "text": line });
            bus.send(SessionEvent { session_id: session_id.clone(), payload });
        }
    })
}

/// Эхо пользовательского сообщения (user-событие с uuid): если сообщение
/// отправлено с удаленного устройства, прикладываем метку происхождения.
fn attach_message_origin(manager: &Arc<SessionProcessManager>, parsed: &mut Value) {
    if parsed.get("type").and_then(Value::as_str) != Some("user") {
        return;
    }
    let Some(uuid) = parsed.get("uuid").and_then(Value::as_str) else {
        return;
    };
    let Some(origin) = manager.origin_for(uuid) else {
        return;
    };
    if let (Some(object), Ok(value)) = (parsed.as_object_mut(), serde_json::to_value(origin)) {
        object.insert("origin".to_string(), value);
    }
}

/// Запросы разрешений запоминаем, чтобы ответ Allow вернул исходный ввод;
/// остальные подтипы получают автоматический отказ, чтобы не зависали.
fn handle_control_requests(manager: &Arc<SessionProcessManager>, session_id: &str, line: &Value) {
    if line.get("type").and_then(Value::as_str) != Some("control_request") {
        return;
    }
    let subtype = line
        .get("request")
        .and_then(|request| request.get("subtype"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    match subtype {
        "can_use_tool" => manager.remember_pending_permission(session_id, line),
        // initialize не трогаем: ответить нечего, и ждать его не нужно.
        "initialize" => {}
        _ => {
            let request_id = line.get("request_id").and_then(Value::as_str).unwrap_or_default();
            let _ = manager.write_frame(session_id, &protocol::control_error(request_id));
        }
    }
}

fn envelope_kind(data: &Value) -> &'static str {
    match data.get("type").and_then(Value::as_str) {
        Some("system") => "system",
        Some("assistant") => "assistant",
        Some("user") => "user",
        Some("stream_event") => "stream_event",
        Some("result") => "result",
        Some("control_request") => "control_request",
        Some("control_response") => "control_response",
        _ => "other",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::message_origins::MessageOrigins;
    use crate::models::MessageOrigin;

    #[test]
    fn attaches_origin_to_user_echo_only_when_recorded() {
        let origins = Arc::new(MessageOrigins::default());
        origins.record(
            "u-1",
            MessageOrigin { ip: "192.168.0.196".to_string(), user_agent: "Chrome".to_string() },
        );
        let manager = Arc::new(SessionProcessManager::with_origins(origins));
        let mut echo = json!({ "type": "user", "uuid": "u-1", "message": { "role": "user", "content": "привет" } });
        attach_message_origin(&manager, &mut echo);
        assert_eq!(echo["origin"]["ip"], "192.168.0.196");
        assert_eq!(echo["origin"]["userAgent"], "Chrome");
        // Локальное сообщение и не-user строки метку не получают.
        let mut local = json!({ "type": "user", "uuid": "u-2", "message": {} });
        attach_message_origin(&manager, &mut local);
        assert!(local.get("origin").is_none());
        let mut assistant = json!({ "type": "assistant", "uuid": "u-1" });
        attach_message_origin(&manager, &mut assistant);
        assert!(assistant.get("origin").is_none());
    }
}
