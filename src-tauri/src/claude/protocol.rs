//! JSON-кадры протокола stream-json, которыми Onto общается с процессом Claude.
//! Формат повторяет кадры официального Agent SDK.

use serde_json::{json, Value};

use crate::models::ImageAttachment;

/// Новое сообщение пользователя для stdin процесса: текст и/или изображения.
pub fn user_message(uuid: &str, text: &str, images: &[ImageAttachment]) -> Value {
    let mut content: Vec<Value> = Vec::new();
    if !text.is_empty() {
        content.push(json!({ "type": "text", "text": text }));
    }
    for image in images {
        content.push(json!({
            "type": "image",
            "source": { "type": "base64", "media_type": image.media_type, "data": image.data }
        }));
    }
    json!({
        "type": "user",
        "uuid": uuid,
        "message": { "role": "user", "content": content },
        "parent_tool_use_id": null,
    })
}

/// Разрешающий ответ на can_use_tool; updatedInput повторяет исходный ввод.
pub fn permission_allow(request_id: &str, updated_input: &Value) -> Value {
    json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": { "behavior": "allow", "updatedInput": updated_input }
        }
    })
}

pub fn permission_deny(request_id: &str, message: &str) -> Value {
    json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": { "behavior": "deny", "message": message, "interrupt": false }
        }
    })
}

/// Ответ ошибкой на незнакомый подтип control_request: лучше явный отказ,
/// чем вечное ожидание ответа процессом Claude.
pub fn control_error(request_id: &str) -> Value {
    json!({
        "type": "control_response",
        "response": {
            "subtype": "error",
            "request_id": request_id,
            "response": { "error": "unsupported control request" }
        }
    })
}

/// Стартовый контрольный запрос: CLI отвечает списком слеш-команд
/// с описаниями, агентами и моделями (available до первого сообщения).
pub fn initialize(request_id: &str) -> Value {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": { "subtype": "initialize" }
    })
}

/// Запрос прерывания текущего хода; обрывает генерацию, сессия жива.
pub fn interrupt(request_id: &str) -> Value {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": { "subtype": "interrupt" }
    })
}

/// Просит Claude переключить режим разрешений, как shift+tab в терминале.
pub fn set_permission_mode(request_id: &str, mode: &str) -> Value {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": { "subtype": "set_permission_mode", "mode": mode }
    })
}

/// Переключение модели сессии (аналог команды /model).
pub fn set_model(request_id: &str, model: &str) -> Value {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": { "subtype": "set_model", "model": model }
    })
}

/// Остановка фоновой задачи CLI (Bash с run_in_background и подобные).
pub fn stop_task(request_id: &str, task_id: &str) -> Value {
    json!({
        "type": "control_request",
        "request_id": request_id,
        "request": { "subtype": "stop_task", "task_id": task_id }
    })
}
