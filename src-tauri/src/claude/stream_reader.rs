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
                let busy_remaining = manager.mark_turn_finished(&session_id);
                if let Some(autonomy) = manager.autonomy() {
                    // Расход хода (B13): копится в бюджет смены до решения on_result.
                    autonomy.note_cost(&session_id, parsed.get("total_cost_usd").and_then(Value::as_f64));
                    let is_error = parsed.get("is_error").and_then(Value::as_bool).unwrap_or(false);
                    let result_text = parsed.get("result").and_then(Value::as_str).unwrap_or("");
                    let num_turns = parsed.get("num_turns").and_then(Value::as_u64);
                    autonomy.on_result(&session_id, is_error, busy_remaining, result_text, num_turns);
                }
            } else if kind == "assistant" {
                // Занятость контекста для порога автопилота: usage основного
                // потока (подагенты и синтетика не считаются).
                if let Some(autonomy) = manager.autonomy() {
                    if let Some(tokens) = assistant_context_tokens(&parsed) {
                        autonomy.note_context_usage(&session_id, tokens);
                    }
                    if let Some((has_tool_use, text)) = assistant_main_report(&parsed) {
                        autonomy.note_assistant(&session_id, has_tool_use, &text);
                    }
                }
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

/// Сообщение основного агента (не подагента и не синтетика): были ли в нем
/// вызовы инструментов и его текст. Нужно автопилоту, чтобы понять, что ход
/// без инструментов после продолжения - это уже итог, а не работа.
fn assistant_main_report(data: &Value) -> Option<(bool, String)> {
    if data.get("parent_tool_use_id").is_some_and(|value| !value.is_null()) {
        return None;
    }
    let message = data.get("message")?;
    if message
        .get("model")
        .and_then(Value::as_str)
        .is_some_and(|model| model.starts_with("<synthetic>"))
    {
        return None;
    }
    let content = message.get("content")?.as_array()?;
    let mut has_tool_use = false;
    let mut texts: Vec<&str> = Vec::new();
    for block in content {
        match block.get("type").and_then(Value::as_str) {
            Some("tool_use") => has_tool_use = true,
            Some("text") => {
                if let Some(text) = block.get("text").and_then(Value::as_str) {
                    texts.push(text);
                }
            }
            _ => {}
        }
    }
    Some((has_tool_use, texts.join("\n")))
}

/// Токены контекста из assistant-кадра основного потока: input плюс кэш.
fn assistant_context_tokens(data: &Value) -> Option<u64> {
    if data.get("parent_tool_use_id").is_some_and(|value| !value.is_null()) {
        return None;
    }
    let message = data.get("message")?;
    if message
        .get("model")
        .and_then(Value::as_str)
        .is_some_and(|model| model.starts_with("<synthetic>"))
    {
        return None;
    }
    let usage = message.get("usage")?;
    let tokens = usage.get("input_tokens").and_then(Value::as_u64).unwrap_or(0)
        + usage.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0)
        + usage.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0);
    if tokens == 0 {
        None
    } else {
        Some(tokens)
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

    #[test]
    fn context_tokens_take_main_stream_usage_only() {
        let main = json!({
            "type": "assistant",
            "parent_tool_use_id": null,
            "message": {
                "model": "deepseek-flash",
                "usage": { "input_tokens": 2000, "cache_read_input_tokens": 840000, "cache_creation_input_tokens": 18000 }
            }
        });
        assert_eq!(assistant_context_tokens(&main), Some(860000));
        let subagent = json!({
            "type": "assistant",
            "parent_tool_use_id": "toolu_1",
            "message": { "usage": { "input_tokens": 500 } }
        });
        assert_eq!(assistant_context_tokens(&subagent), None);
        let synthetic = json!({
            "type": "assistant",
            "parent_tool_use_id": null,
            "message": { "model": "<synthetic>", "usage": { "input_tokens": 10 } }
        });
        assert_eq!(assistant_context_tokens(&synthetic), None);
        assert_eq!(assistant_context_tokens(&json!({ "type": "assistant", "message": {} })), None);
    }
}
