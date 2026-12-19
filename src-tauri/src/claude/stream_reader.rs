//! Читатели stdout/stderr процесса Claude: каждая строка становится событием
//! для фронтенда. Обертка {kind, data} избавляет фронтенд от парсинга сырого
//! поля type и позволяет добавлять собственные виды событий.

use std::io::{BufRead, BufReader};
use std::process::{ChildStderr, ChildStdout};
use std::thread;
use std::thread::JoinHandle;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use super::protocol;
use super::session_process::{SessionEventSink, SessionProcessManager};
use super::stream_batch::StreamBatcher;
use crate::models::SessionEvent;

/// Читает stdout до EOF и пересылает строки в канал сессии; частые дельты
/// стрима склеиваются пачками, чтобы не заваливать окно событиями.
pub fn spawn_stdout_reader(
    app: AppHandle,
    session_id: String,
    stdout: ChildStdout,
    events: SessionEventSink,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let emit_session = session_id.clone();
        let batcher = StreamBatcher::new(move |payload: Value| {
            events.send(SessionEvent { session_id: emit_session.clone(), payload });
        });
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            let parsed = serde_json::from_str::<Value>(&line).unwrap_or_else(|_| {
                json!({ "type": "raw", "text": line })
            });
            handle_control_requests(&app, &session_id, &parsed);
            let kind = envelope_kind(&parsed);
            // Результат закрывает один отправленный ход: состояние нужно
            // бэкенду, чтобы восстановить статус после перезагрузки окна.
            if kind == "result" {
                app.state::<SessionProcessManager>().mark_turn_finished(&session_id);
            }
            batcher.push(kind, parsed);
        }
    })
}

/// stderr не парсится: это диагностика, которую показываем как текст.
pub fn spawn_stderr_reader(session_id: String, stderr: ChildStderr, events: SessionEventSink) -> JoinHandle<()> {
    thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            let payload = json!({ "kind": "stderr", "text": line });
            events.send(SessionEvent { session_id: session_id.clone(), payload });
        }
    })
}

/// Запросы разрешений запоминаем, чтобы ответ Allow вернул исходный ввод;
/// остальные подтипы получают автоматический отказ, чтобы не зависали.
fn handle_control_requests(app: &AppHandle, session_id: &str, line: &Value) {
    if line.get("type").and_then(Value::as_str) != Some("control_request") {
        return;
    }
    let subtype = line
        .get("request")
        .and_then(|request| request.get("subtype"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let manager = app.state::<SessionProcessManager>();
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
